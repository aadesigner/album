import { describe, expect, it } from "vitest";
import { createVisibilitySaver } from "./designVisibility";

function fakeServer(initial: string[]) {
  const server = { hidden: [...initial], fail: false, saves: 0 };
  const tick = () => new Promise((r) => setTimeout(r, 5));
  const saver = () => createVisibilitySaver({
    load: async () => { await tick(); return [...server.hidden]; },
    save: async (ids) => {
      await tick();
      if (server.fail) throw new Error("offline");
      server.saves += 1;
      server.hidden = ids;
    },
  });
  return { server, saver, tick };
}

describe("design visibility saving", () => {
  it("keeps clicks made while another save is running", async () => {
    const { server, saver, tick } = fakeServer(["a", "b", "c"]);
    const set = saver();
    const first = set(["a"], false);
    await tick();
    await tick();
    const second = set(["b"], false);
    await Promise.all([first, second]);
    expect(server.hidden).toEqual(["c"]);
  });

  it("does not undo changes made in another tab", async () => {
    const { server, saver } = fakeServer(["a", "b"]);
    const tab1 = saver();
    const tab2 = saver();
    await tab1(["a"], false);
    await tab2(["x"], true);
    expect(server.hidden).toEqual(["b", "x"]);
  });

  it("lets the last click win", async () => {
    const { server, saver } = fakeServer(["a"]);
    const set = saver();
    await Promise.all([set(["a"], false), set(["a"], true)]);
    expect(server.hidden).toEqual(["a"]);
  });

  it("reports a failed save and works again afterwards", async () => {
    const { server, saver } = fakeServer(["a"]);
    const set = saver();
    server.fail = true;
    await expect(set(["a"], false)).rejects.toThrow("offline");
    server.fail = false;
    await set(["b"], true);
    expect(server.hidden).toEqual(["a", "b"]);
  });
});
