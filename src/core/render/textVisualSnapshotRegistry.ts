export interface TextVisualSnapshot {
  x: number;
  y: number;
  displayWidth: number;
  displayHeight: number;
  pivotX: number;
  pivotY: number;
  selectionBoundsTight: boolean;
}

const snapshots = new Map<string, TextVisualSnapshot>();
const listenersByLayerId = new Map<string, Set<() => void>>();

export function setTextVisualSnapshot(layerId: string, snapshot: TextVisualSnapshot): void {
  const previous = snapshots.get(layerId);
  snapshots.set(layerId, snapshot);
  if (
    previous?.x === snapshot.x && previous.y === snapshot.y &&
    previous.displayWidth === snapshot.displayWidth &&
    previous.displayHeight === snapshot.displayHeight &&
    previous.pivotX === snapshot.pivotX && previous.pivotY === snapshot.pivotY &&
    previous.selectionBoundsTight === snapshot.selectionBoundsTight
  ) return;
  listenersByLayerId.get(layerId)?.forEach((listener) => listener());
}

export function getTextVisualSnapshot(layerId: string): TextVisualSnapshot | undefined {
  return snapshots.get(layerId);
}

export function deleteTextVisualSnapshot(layerId: string): boolean {
  const deleted = snapshots.delete(layerId);
  if (deleted) listenersByLayerId.get(layerId)?.forEach((listener) => listener());
  return deleted;
}

export function subscribeToTextVisualSnapshot(layerId: string, listener: () => void): () => void {
  let listeners = listenersByLayerId.get(layerId);
  if (!listeners) {
    listeners = new Set();
    listenersByLayerId.set(layerId, listeners);
  }
  listeners.add(listener);
  return () => {
    listeners?.delete(listener);
    if (listeners?.size === 0) listenersByLayerId.delete(layerId);
  };
}

export function clearTextVisualSnapshots(): void {
  for (const layerId of snapshots.keys()) deleteTextVisualSnapshot(layerId);
  listenersByLayerId.clear();
}
