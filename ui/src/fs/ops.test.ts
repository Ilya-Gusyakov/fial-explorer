import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

import { deleteEntries, renameEntry, runOp, runOps } from "./ops";

const invokeMock = vi.mocked(invoke);
const listenMock = vi.mocked(listen);

/** Matches `EventCallback<T>` contravariantly: any real event payload fits. */
type FakeHandler = (event: { payload: unknown; event: unknown; id: number }) => void;


interface Subscription {
  event: string;
  handler: FakeHandler;
  unlisten: ReturnType<typeof vi.fn>;
}

let subscriptions: Subscription[] = [];

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockResolvedValue(undefined);
  listenMock.mockReset();
  subscriptions = [];
  listenMock.mockImplementation((async (event: string, handler: FakeHandler) => {
    const subscription: Subscription = { event, handler, unlisten: vi.fn() };
    subscriptions.push(subscription);
    return subscription.unlisten;
  }) as unknown as typeof listen);
});

/** Lets the async `listen` mocks settle before events are emitted. */
async function flush(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

function emit(event: string, payload: unknown): void {
  for (const subscription of subscriptions) {
    if (subscription.event === event) {
      subscription.handler({ event, id: 0, payload });
    }
  }
}

function opIdOf(callIndex: number): number {
  const call = invokeMock.mock.calls[callIndex];
  if (call === undefined) throw new Error("command was not invoked");
  return (call[1] as { opId: number }).opId;
}

describe("runOp", () => {
  it("passes a unique opId to the command and unsubscribes after done", async () => {
    const promise = runOp("copy", "C:\\a", "C:\\b");
    await flush();

    expect(invokeMock).toHaveBeenCalledExactlyOnceWith("fx_copy", {
      src: "C:\\a",
      dst: "C:\\b",
      opId: opIdOf(0),
    });
    expect(subscriptions).toHaveLength(3);

    emit("fx://op-done", { opId: opIdOf(0), status: "done" });

    await expect(promise).resolves.toBe("done");
    for (const subscription of subscriptions) {
      expect(subscription.unlisten).toHaveBeenCalledTimes(1);
    }
  });

  it("passes a distinct opId to every next operation", async () => {
    const first = runOp("copy", "C:\\a", "C:\\b");
    await flush();
    emit("fx://op-done", { opId: opIdOf(0), status: "done" });
    await first;

    const second = runOp("move", "C:\\a", "C:\\b");
    await flush();
    expect(invokeMock).toHaveBeenLastCalledWith("fx_move", {
      src: "C:\\a",
      dst: "C:\\b",
      opId: opIdOf(1),
    });
    emit("fx://op-done", { opId: opIdOf(1), status: "cancelled" });
    await expect(second).resolves.toBe("cancelled");

    const ids = invokeMock.mock.calls.map((call) => (call[1] as { opId: number }).opId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("forwards progress payloads of its own operation only", async () => {
    const seen: Array<{ bytesDone: number; bytesTotal: number | null; current: string }> = [];
    const promise = runOp("copy", "C:\\a", "C:\\b", (progress) => seen.push(progress));
    await flush();
    const opId = opIdOf(0);

    emit("fx://op-progress", { opId, bytesDone: 5, bytesTotal: 10, current: "f1" });
    emit("fx://op-progress", { opId: opId + 999, bytesDone: 1000, bytesTotal: 2000, current: "other" });
    emit("fx://op-done", { opId, status: "done" });

    await expect(promise).resolves.toBe("done");
    expect(seen).toEqual([{ bytesDone: 5, bytesTotal: 10, current: "f1" }]);
  });

  it("ignores done events of other operations", async () => {
    const promise = runOp("copy", "C:\\a", "C:\\b");
    await flush();
    const opId = opIdOf(0);

    emit("fx://op-done", { opId: opId + 1, status: "done" });
    await flush();
    const settled = await Promise.race([
      promise.then(() => "settled"),
      flush().then(() => "pending"),
    ]);
    expect(settled).toBe("pending");

    emit("fx://op-done", { opId, status: "done" });
    await expect(promise).resolves.toBe("done");
  });

  it("rejects on the error event of its own operation and unsubscribes", async () => {
    const promise = runOp("copy", "C:\\a", "C:\\b");
    await flush();
    const opId = opIdOf(0);

    emit("fx://op-error", {
      opId,
      error: { kind: "destinationExists", message: "destination exists" },
    });

    await expect(promise).rejects.toThrow("destination exists");
    for (const subscription of subscriptions) {
      expect(subscription.unlisten).toHaveBeenCalledTimes(1);
    }
  });

  it("rejects and unsubscribes when the command itself fails", async () => {
    invokeMock.mockRejectedValueOnce(new Error("boom"));

    await expect(runOp("copy", "C:\\a", "C:\\b")).rejects.toThrow("boom");
    for (const subscription of subscriptions) {
      expect(subscription.unlisten).toHaveBeenCalledTimes(1);
    }
  });
});

describe("runOps", () => {
  it("copies each source into the destination directory under its own name", async () => {
    const promise = runOps("copy", ["C:\\src\\a.txt", "C:\\src\\sub"], "C:\\dst");
    await flush();

    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock.mock.calls[0]).toEqual([
      "fx_copy",
      { src: "C:\\src\\a.txt", dst: "C:\\dst\\a.txt", opId: opIdOf(0) },
    ]);

    emit("fx://op-done", { opId: opIdOf(0), status: "done" });
    await flush();
    expect(invokeMock).toHaveBeenCalledTimes(2);
    expect(invokeMock.mock.calls[1]).toEqual([
      "fx_copy",
      { src: "C:\\src\\sub", dst: "C:\\dst\\sub", opId: opIdOf(1) },
    ]);

    emit("fx://op-done", { opId: opIdOf(1), status: "done" });
    await expect(promise).resolves.toEqual(["done", "done"]);
  });

  it("runs the queue sequentially with its own opId per file", async () => {
    const promise = runOps("copy", ["C:\\a\\1", "C:\\a\\2"], "C:\\b");
    await flush();

    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenNthCalledWith(1, "fx_copy", {
      src: "C:\\a\\1",
      dst: "C:\\b\\1",
      opId: opIdOf(0),
    });

    emit("fx://op-done", { opId: opIdOf(0), status: "done" });
    await flush();

    expect(invokeMock).toHaveBeenCalledTimes(2);
    expect(invokeMock).toHaveBeenNthCalledWith(2, "fx_copy", {
      src: "C:\\a\\2",
      dst: "C:\\b\\2",
      opId: opIdOf(1),
    });

    emit("fx://op-done", { opId: opIdOf(1), status: "done" });
    await expect(promise).resolves.toEqual(["done", "done"]);
  });

  it("stops at the first error and does not start the next file", async () => {
    const promise = runOps("copy", ["C:\\a\\1", "C:\\a\\2"], "C:\\b");
    await flush();

    expect(invokeMock).toHaveBeenCalledTimes(1);
    emit("fx://op-error", {
      opId: opIdOf(0),
      error: { kind: "io", message: "disk full" },
    });

    await expect(promise).rejects.toThrow("disk full");
    expect(invokeMock).toHaveBeenCalledTimes(1);
  });
});

describe("deleteEntries", () => {
  it("deletes paths sequentially with the permanent flag", async () => {
    await deleteEntries(["C:\\a", "C:\\b"], true);

    expect(invokeMock).toHaveBeenNthCalledWith(1, "fx_delete", {
      path: "C:\\a",
      permanent: true,
    });
    expect(invokeMock).toHaveBeenNthCalledWith(2, "fx_delete", {
      path: "C:\\b",
      permanent: true,
    });
  });
});

describe("renameEntry", () => {
  it("renames through the rename command", async () => {
    invokeMock.mockResolvedValueOnce("C:\\a\\new.txt");

    await expect(renameEntry("C:\\a\\old.txt", "new.txt")).resolves.toBe("C:\\a\\new.txt");

    expect(invokeMock).toHaveBeenCalledExactlyOnceWith("fx_rename", {
      src: "C:\\a\\old.txt",
      newName: "new.txt",
    });
  });
});

describe("queue hooks", () => {
  it("runOp reports its opId before invoking the command", async () => {
    const ids: number[] = [];
    const promise = runOp("copy", "C:\\a", "C:\\b", undefined, (id) => ids.push(id));
    await flush();

    expect(ids).toEqual([opIdOf(0)]);

    emit("fx://op-done", { opId: opIdOf(0), status: "done" });
    await expect(promise).resolves.toBe("done");
  });

  it("runOps reports each source and forwards progress to hooks", async () => {
    const starts: Array<[number, number, number, string]> = [];
    const progress: Array<{
      bytesDone: number;
      bytesTotal: number | null;
      current: string;
    }> = [];
    const promise = runOps("move", ["C:\\a\\1.txt", "C:\\a\\2.txt"], "C:\\b", {
      onItemStart: (opId, index, total, src) => starts.push([opId, index, total, src]),
      onProgress: (item) => progress.push(item),
    });
    await flush();

    expect(starts).toEqual([[opIdOf(0), 1, 2, "C:\\a\\1.txt"]]);

    emit("fx://op-progress", { opId: opIdOf(0), bytesDone: 1, bytesTotal: 2, current: "f1" });
    emit("fx://op-done", { opId: opIdOf(0), status: "done" });
    await flush();

    expect(starts).toEqual([
      [opIdOf(0), 1, 2, "C:\\a\\1.txt"],
      [opIdOf(1), 2, 2, "C:\\a\\2.txt"],
    ]);
    expect(progress).toEqual([{ bytesDone: 1, bytesTotal: 2, current: "f1" }]);

    emit("fx://op-done", { opId: opIdOf(1), status: "done" });
    await expect(promise).resolves.toEqual(["done", "done"]);
  });

  it("runOps stops the queue when the current item is cancelled", async () => {
    const starts: number[] = [];
    const promise = runOps("copy", ["C:\\a\\1", "C:\\a\\2"], "C:\\b", {
      onItemStart: (_opId, index) => starts.push(index),
    });
    await flush();

    emit("fx://op-done", { opId: opIdOf(0), status: "cancelled" });

    await expect(promise).resolves.toEqual(["cancelled"]);
    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(starts).toEqual([1]);
  });

  it("deleteEntries reports each path before deleting it", async () => {
    const order: string[] = [];
    invokeMock.mockImplementationOnce(async () => {
      order.push("delete");
      return undefined;
    });
    invokeMock.mockImplementationOnce(async () => {
      order.push("delete");
      return undefined;
    });

    await deleteEntries(["C:\\a", "C:\\b"], true, {
      onItemStart: (index, total, path) => order.push(`${index}/${total}:${path}`),
    });

    expect(order).toEqual(["1/2:C:\\a", "delete", "2/2:C:\\b", "delete"]);
  });

  it("deleteEntries stops at the first failure", async () => {
    const starts: number[] = [];
    invokeMock.mockRejectedValueOnce(new Error("denied"));

    await expect(
      deleteEntries(["C:\\a", "C:\\b"], false, {
        onItemStart: (index) => starts.push(index),
      }),
    ).rejects.toThrow("denied");

    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(starts).toEqual([1]);
  });
});
