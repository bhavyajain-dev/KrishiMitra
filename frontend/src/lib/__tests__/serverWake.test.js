import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchWhenAwake } from "../serverWake";

const reply = (status) => ({ status, ok: status < 400 });
const delays = [0, 0];

afterEach(() => vi.unstubAllGlobals());

describe("fetchWhenAwake", () => {
  it("keeps trying while the server wakes up", async () => {
    const fetch = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValueOnce(reply(429)).mockResolvedValueOnce(reply(200));
    vi.stubGlobal("fetch", fetch);
    const onWaiting = vi.fn();
    expect((await fetchWhenAwake("/x", {}, { delays, onWaiting })).status).toBe(200);
    expect(onWaiting).toHaveBeenCalledTimes(2);
  });

  it("does not repeat a real answer such as 'signed out'", async () => {
    const fetch = vi.fn().mockResolvedValue(reply(401));
    vi.stubGlobal("fetch", fetch);
    expect((await fetchWhenAwake("/x", {}, { delays })).status).toBe(401);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("gives up after the last try", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(fetchWhenAwake("/x", {}, { delays })).rejects.toThrow("Failed to fetch");
  });

  it("says at once when there is no internet", async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetch);
    vi.stubGlobal("navigator", { onLine: false });
    await expect(fetchWhenAwake("/x", {}, { delays })).rejects.toThrow("offline");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
