import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const localNimiDir = path.join(appRoot, '.nimi', 'local');
const pipCacheDir = path.join(localNimiDir, 'pip-cache');
const pythonArchiveCacheDir = path.join(localNimiDir, 'python-archives');
const isWindows = process.platform === 'win32';
const forceFlag = process.argv.includes('--force');

const RUNTIME_SCHEMA_VERSION = 1;
const PYTHON_MINOR_TAG = '3.11';

/**
 * Pinned, SHA256-verified Astral python-build-standalone `install_only_stripped`
 * CPython 3.11 archives for Windows x64 and macOS arm64.
 *
 * - Relocatable standalone Python (zero `.venv`, zero `pyvenv.cfg`, zero host Python dependency)
 * - Preinstalls vendored Sanic 23.3.0 wheels + all `chaiNNer_standard` binary wheels (`--no-compile`)
 * - Strips `__pycache__`, `*.pyc`, `*.pyo`, and symlinks before verification and packaging
 */
export const PORTABLE_PYTHON_BUILDS = Object.freeze({
  'win32-x64': Object.freeze({
    releaseTag: '20261215',
    pythonVersion: '3.11.18',
    filename: 'cpython-3.11.18+20261215-x86_64-pc-windows-msvc-install_only_stripped.tar.gz',
    url: 'https://github.com/astral-sh/python-build-standalone/releases/download/20261215/cpython-3.11.18%2B20261215-x86_64-pc-windows-msvc-install_only_stripped.tar.gz',
    sha256: '6d08094757f2f7a0dc7bd6f64bdbd4cab2210c4ba203344cd496b1d506c0379e',
  }),
  'darwin-arm64': Object.freeze({
    releaseTag: '20261215',
    pythonVersion: '3.11.18',
    filename: 'cpython-3.11.18+20261215-aarch64-apple-darwin-install_only_stripped.tar.gz',
    url: 'https://github.com/astral-sh/python-build-standalone/releases/download/20261215/cpython-3.11.18%2B20261215-aarch64-apple-darwin-install_only_stripped.tar.gz',
    sha256: '4532afc17efb9c01267f8ff8e691b5cbd7479e5dfa77c8987043c8d6124af2c8',
  }),
});

export const CHAINNER_PYPI_REQUIREMENTS = Object.freeze([
  // Server deps (setuptools provides pkg_resources required by tracerite==1.1.0)
  'setuptools==75.8.0',
  'websockets==11.0.3',
  'psutil==5.9.5',
  'aiohttp==3.9.3',
  // chaiNNer_standard exact upstream pins
  'numpy==1.24.4',
  'opencv-python==4.8.0.76',
  'Pillow==9.2.0',
  'pillow-avif-plugin==1.4.3',
  'ffmpeg-python==0.2.0',
  'requests==2.28.2',
  'google-re2==1.0',
  'scipy==1.9.3',
  'wcmatch==8.4.1',
  'numba==0.57.1',
  'PyMatting==1.1.10',
  'chainner_ext==0.3.10',
]);

const VENDORED_WHEEL_RELPATHS = Object.freeze([
  'aiofiles/aiofiles-23.1.0-py3-none-any.whl',
  'chainner-pip/chainner_pip-23.2.0-py3-none-any.whl',
  'html5tagger/html5tagger-1.3.0-py3-none-any.whl',
  'pynvml/pynvml-11.5.0-py3-none-any.whl',
  'sanic-routing/sanic_routing-22.8.0-py3-none-any.whl',
  'tracerite/tracerite-1.1.0-py3-none-any.whl',
  'Sanic-Cors/Sanic_Cors-2.2.0-py2.py3-none-any.whl',
  'sanic/sanic-23.3.0-py3-none-any.whl',
]);

export function resolvePortablePythonExecutable(pythonRoot) {
  if (isWindows) {
    return path.join(pythonRoot, 'python.exe');
  }
  const versioned = path.join(pythonRoot, 'bin', `python${PYTHON_MINOR_TAG}`);
  if (existsSync(versioned)) {
    return versioned;
  }
  return path.join(pythonRoot, 'bin', 'python3');
}

export function resolveStagedRuntimePaths(root = appRoot) {
  const runtimeDir = path.join(root, '.nimi', 'local', 'chainner-runtime');
  const pythonDir = path.join(runtimeDir, 'python');
  const backendSrcDir = path.join(runtimeDir, 'backend', 'src');
  return {
    runtimeDir,
    pythonDir,
    pythonExe: resolvePortablePythonExecutable(pythonDir),
    backendSrcDir,
    manifestPath: path.join(runtimeDir, 'runtime-manifest.json'),
  };
}

function getPinnedPythonSpec() {
  const key = `${process.platform}-${process.arch}`;
  const spec = PORTABLE_PYTHON_BUILDS[key];
  if (!spec) {
    throw new Error(
      `Unsupported host platform for portable chaiNNer Python 3.11 runtime: ${key}. Supported targets: ${Object.keys(PORTABLE_PYTHON_BUILDS).join(', ')}.`,
    );
  }
  return spec;
}

function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

function runChecked(command, args, options = {}) {
  const result = spawnSync(command, args, {
    stdio: 'inherit',
    windowsHide: true,
    ...options,
  });
  if (result.error) {
    throw new Error(`Failed to execute ${command}: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} exited with status ${String(result.status)}`);
  }
}

function ensurePinnedPythonArchive(spec) {
  mkdirSync(pythonArchiveCacheDir, { recursive: true });
  const archivePath = path.join(pythonArchiveCacheDir, spec.filename);
  if (existsSync(archivePath)) {
    if (sha256File(archivePath) === spec.sha256) {
      return archivePath;
    }
    rmSync(archivePath, { force: true });
  }
  const tmpPath = `${archivePath}.tmp`;
  rmSync(tmpPath, { force: true });
  process.stdout.write(`[nimi-app] Downloading portable CPython ${spec.pythonVersion} (${spec.filename})...\n`);
  runChecked(isWindows ? 'curl.exe' : 'curl', [
    '-fSL',
    '--retry',
    '3',
    '--retry-delay',
    '2',
    '-o',
    tmpPath,
    spec.url,
  ]);
  const actualHash = sha256File(tmpPath);
  if (actualHash !== spec.sha256) {
    rmSync(tmpPath, { force: true });
    throw new Error(`SHA256 mismatch for ${spec.filename}: expected ${spec.sha256}, got ${actualHash}`);
  }
  renameSync(tmpPath, archivePath);
  return archivePath;
}

function stripBytecodeAndSymlinks(dirPath) {
  if (!existsSync(dirPath)) return;
  for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    const st = lstatSync(full);
    if (st.isSymbolicLink()) {
      rmSync(full, { force: true });
      continue;
    }
    if (st.isDirectory()) {
      if (entry.name === '__pycache__') {
        rmSync(full, { recursive: true, force: true });
        continue;
      }
      stripBytecodeAndSymlinks(full);
      continue;
    }
    if (entry.name.endsWith('.pyc') || entry.name.endsWith('.pyo')) {
      rmSync(full, { force: true });
    }
  }
}

function maxMtimeMs(targetPath) {
  if (!existsSync(targetPath)) return 0;
  const st = statSync(targetPath);
  if (st.isFile()) return Math.floor(st.mtimeMs);
  let latest = 0;
  for (const entry of readdirSync(targetPath, { withFileTypes: true })) {
    if (entry.name === '__pycache__' || entry.name.endsWith('.pyc') || entry.name.endsWith('.pyo')) {
      continue;
    }
    const child = maxMtimeMs(path.join(targetPath, entry.name));
    if (child > latest) latest = child;
  }
  return latest;
}

export function verifyPortablePythonRuntime(pythonRoot) {
  const pythonExe = resolvePortablePythonExecutable(pythonRoot);
  if (!existsSync(pythonExe)) {
    throw new Error(`Portable Python executable missing at ${pythonExe}`);
  }
  const probeScript = [
    'import json, sys, sanic, sanic_cors, cv2, numpy, PIL, scipy, chainner_ext, numba, pymatting, re2, psutil, aiohttp, websockets',
    'print(json.dumps({',
    '  "python": sys.version.split()[0],',
    '  "sanic": sanic.__version__,',
    '  "cv2": cv2.__version__,',
    '  "numpy": numpy.__version__,',
    '  "pillow": PIL.__version__,',
    '  "scipy": scipy.__version__,',
    '  "chainner_ext": getattr(chainner_ext, "__version__", "installed")',
    '}))',
  ].join('\n');

  const res = spawnSync(pythonExe, ['-I', '-B', '-X', 'utf8', '-c', probeScript], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 30_000,
    env: {
      ...process.env,
      PYTHONDONTWRITEBYTECODE: '1',
      PYTHONNOUSERSITE: '1',
    },
  });
  if (res.error) {
    throw new Error(`Failed verifying portable Python runtime: ${res.error.message}`);
  }
  if (res.status !== 0) {
    throw new Error(`Portable Python verification failed (exit ${String(res.status)}): ${res.stderr || res.stdout}`);
  }
  return JSON.parse(res.stdout.trim());
}

export function prepareChaiNNerRuntime(root = appRoot) {
  const spec = getPinnedPythonSpec();
  const paths = resolveStagedRuntimePaths(root);
  const sourceBackendSrc = path.join(root, 'backend', 'src');
  if (!existsSync(path.join(sourceBackendSrc, 'run.py'))) {
    throw new Error(`Upstream chaiNNer backend/src/run.py is missing at ${sourceBackendSrc}`);
  }

  const backendMtime = maxMtimeMs(sourceBackendSrc);

  if (!forceFlag && existsSync(paths.pythonExe) && existsSync(paths.manifestPath) && existsSync(path.join(paths.backendSrcDir, 'run.py'))) {
    try {
      const existing = JSON.parse(readFileSync(paths.manifestPath, 'utf8'));
      if (
        existing.schemaVersion === RUNTIME_SCHEMA_VERSION
        && existing.platform === `${process.platform}-${process.arch}`
        && existing.pythonSha256 === spec.sha256
      ) {
        if (existing.backendMtime !== backendMtime) {
          rmSync(paths.backendSrcDir, { recursive: true, force: true });
          cpSync(sourceBackendSrc, paths.backendSrcDir, {
            recursive: true,
            dereference: true,
            filter: (srcPath) => {
              const base = path.basename(srcPath);
              return base !== '__pycache__' && !base.endsWith('.pyc') && !base.endsWith('.pyo');
            },
          });
          existing.backendMtime = backendMtime;
          writeFileSync(paths.manifestPath, `${JSON.stringify(existing, null, 2)}\n`);
        }
        return verifyPortablePythonRuntime(paths.pythonDir);
      }
    } catch {
      // Rebuild cleanly below.
    }
  }

  const archivePath = ensurePinnedPythonArchive(spec);
  rmSync(paths.runtimeDir, { recursive: true, force: true });
  mkdirSync(paths.runtimeDir, { recursive: true });
  mkdirSync(pipCacheDir, { recursive: true });

  process.stdout.write(`[nimi-app] Extracting standalone CPython ${spec.pythonVersion}...\n`);
  runChecked('tar', ['-xzf', archivePath, '-C', paths.runtimeDir]);
  if (!existsSync(paths.pythonExe)) {
    throw new Error(`Extracted archive did not produce ${paths.pythonExe}`);
  }

  const pipEnv = {
    ...process.env,
    PIP_CACHE_DIR: pipCacheDir,
    PIP_DISABLE_PIP_VERSION_CHECK: '1',
    PYTHONDONTWRITEBYTECODE: '1',
    PYTHONNOUSERSITE: '1',
  };

  // Install vendored Sanic server wheels + PyPI server & chaiNNer_standard binary wheels in a single pass
  const whlsRoot = path.join(sourceBackendSrc, 'dependencies', 'whls');
  const vendoredWhls = VENDORED_WHEEL_RELPATHS.map((rel) => {
    const full = path.join(whlsRoot, ...rel.split('/'));
    if (!existsSync(full)) {
      throw new Error(`Missing vendored chaiNNer wheel: ${full}`);
    }
    return full;
  });
  process.stdout.write('[nimi-app] Installing Sanic 23.3.0 & chaiNNer_standard binary wheels into standalone Python 3.11...\n');
  runChecked(
    paths.pythonExe,
    [
      '-I',
      '-B',
      '-X',
      'utf8',
      '-m',
      'pip',
      'install',
      '--no-compile',
      '--no-warn-script-location',
      '--only-binary=:all:',
      ...vendoredWhls,
      ...CHAINNER_PYPI_REQUIREMENTS,
    ],
    { env: pipEnv },
  );

  // Copy backend/src cleanly
  cpSync(sourceBackendSrc, paths.backendSrcDir, {
    recursive: true,
    dereference: true,
    filter: (srcPath) => {
      const base = path.basename(srcPath);
      return base !== '__pycache__' && !base.endsWith('.pyc') && !base.endsWith('.pyo');
    },
  });

  // Remove any __pycache__, .pyc, .pyo, or symlinks from the staged runtime
  stripBytecodeAndSymlinks(paths.runtimeDir);

  const verified = verifyPortablePythonRuntime(paths.pythonDir);
  writeFileSync(
    paths.manifestPath,
    `${JSON.stringify(
      {
        schemaVersion: RUNTIME_SCHEMA_VERSION,
        platform: `${process.platform}-${process.arch}`,
        pythonVersion: spec.pythonVersion,
        pythonSha256: spec.sha256,
        backendMtime,
        verified,
      },
      null,
      2,
    )}\n`,
  );
  process.stdout.write(
    `[nimi-app] Staged portable chaiNNer Python ${verified.python} (Sanic ${verified.sanic}, OpenCV ${verified.cv2}, NumPy ${verified.numpy}, Pillow ${verified.pillow})\n`,
  );
  return verified;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  prepareChaiNNerRuntime(appRoot);
}
