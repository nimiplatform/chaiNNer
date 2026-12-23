import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from 'react-query';
import { log } from '../common/log';
import { mountPipelineArchitectOverlay } from '../nimi/architect-overlay';
import { initNimiShellForNativeRenderer } from '../nimi/shell-bootstrap';
import { App } from './app';

initNimiShellForNativeRenderer();

log.addTransport({
    log: ({ level, message, additional }) => {
        if (level === 0) {
            console.error(message, ...additional);
        } else if (level === 1) {
            console.warn(message, ...additional);
        } else if (level === 2) {
            console.info(message, ...additional);
        } else {
            console.debug(message, ...additional);
        }
    },
});

const queryClient = new QueryClient();

const container = document.getElementById('root');
const root = createRoot(container!);
root.render(
    <QueryClientProvider client={queryClient}>
        <App />
    </QueryClientProvider>
);

mountPipelineArchitectOverlay();
