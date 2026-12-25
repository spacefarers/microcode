import { describe, expect, it } from "vite-plus/test";
import {
  createChatCanvasStore,
  resolveChatCanvasModel,
  type ChatCanvasMeasurements,
} from "./canvasStore";

const measurements = (width: number, height = 900): ChatCanvasMeasurements => ({
  width,
  height,
  padding: 48,
  maxChatWidth: 768,
  maxHtmlPreviewWidth: 768,
  minChatWidth: 640,
  composerHeight: 180,
  timelineGutter: 0,
  findBar: null,
});

describe("chat canvas model", () => {
  it("centers the chat across the entire canvas without reserving a side column", () => {
    const { layout } = resolveChatCanvasModel({ measurements: measurements(1400), preview: null });
    expect(layout.chat.left).toBe(316);
    expect(layout.chat.width).toBe(768);
  });
  it("keeps state identity when a measurement repeats", () => {
    const store = createChatCanvasStore();
    store.getState().setMeasurements(measurements(1400), false);
    const before = store.getState();
    store.getState().setMeasurements(measurements(1400), false);
    const measured = store.getState();
    expect(measured.measurements).toBe(before.measurements);
    expect(store.getState()).toBe(measured);
    store.getState().setMeasurements({ ...measurements(1400), width: 900 }, false);
    expect(store.getState().measurements.width).toBe(900);
    expect(store.getState()).not.toBe(measured);
  });
});
