import type { Item, Raster, RenderOptions, RgbImage } from '../core/types';

/** A request renders either a scaled preview or the full-size output. */
export type RequestKind = 'preview' | 'output';

/** Message sent from the main thread to the sorter worker. */
export interface RenderRequest {
  id: number;
  kind: RequestKind;
  image: RgbImage;
  options: RenderOptions;
  /** Required for `preview`, ignored for `output`. */
  width?: number;
  /** Required for `preview`, ignored for `output`. */
  height?: number;
}

/** Progress, reported after each bucketize row chunk. */
export interface ProgressResponse {
  id: number;
  kind: 'progress';
  done: number;
  total: number;
}

/** Final raster and mode-appropriate display statistics for a request. */
export interface ResultResponse {
  id: number;
  kind: 'result';
  raster: Raster;
  items: Item[];
  options: RenderOptions;
}

/** A request failed; `message` is safe to display. */
export interface ErrorResponse {
  id: number;
  kind: 'error';
  message: string;
}

/** Discriminated union of everything the worker receives. */
export type WorkerRequest = RenderRequest;

/** Discriminated union of everything the worker sends. */
export type WorkerResponse = ProgressResponse | ResultResponse | ErrorResponse;

/**
 * Buffers that should be transferred (not copied) when posting a request.
 * The image pixel buffer is moved into the worker.
 */
export function requestTransferables(request: WorkerRequest): Transferable[] {
  return [request.image.data.buffer as ArrayBuffer];
}

/** Buffers that should be transferred when posting a response. */
export function responseTransferables(response: WorkerResponse): Transferable[] {
  return response.kind === 'result' ? [response.raster.data.buffer as ArrayBuffer] : [];
}
