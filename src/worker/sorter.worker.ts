import { renderOutputResult, renderPreviewResult } from '../core/pipeline';
import type { ProgressFn } from '../core/types';
import { responseTransferables } from './protocol';
import type { WorkerRequest, WorkerResponse } from './protocol';

/**
 * Minimal worker global surface. The project compiles with the DOM lib, which
 * types `self` as `Window`; this narrows it to what a dedicated worker uses.
 */
interface WorkerScope {
  onmessage: ((this: WorkerScope, event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage(message: WorkerResponse, transfer?: Transferable[]): void;
}

const scope = self as unknown as WorkerScope;

function post(response: WorkerResponse): void {
  scope.postMessage(response, responseTransferables(response));
}

function handle(request: WorkerRequest): void {
  const { id, kind, image, options, width, height } = request;
  const progress: ProgressFn = (done, total) => {
    post({ id, kind: 'progress', done, total });
  };

  try {
    const result =
      kind === 'preview'
        ? renderPreviewResult(
            image,
            options,
            width ?? image.width,
            height ?? image.height,
            progress,
          )
        : renderOutputResult(image, options, progress);
    post({
      id,
      kind: 'result',
      raster: result.raster,
      items: result.items,
      options,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    post({ id, kind: 'error', message });
  }
}

scope.onmessage = (event: MessageEvent<WorkerRequest>): void => {
  handle(event.data);
};
