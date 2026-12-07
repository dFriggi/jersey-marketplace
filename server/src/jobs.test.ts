import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startJobs } from "./jobs";

const aJob = (run: () => Promise<unknown>, name = "teste") => ({ name, run });

describe("startJobs", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("roda os jobs a cada intervalo", async () => {
    const dispatch = vi.fn().mockResolvedValue(undefined);
    const stop = startJobs({ intervalMs: 1000, jobs: [aJob(dispatch)] });

    await vi.advanceTimersByTimeAsync(999);
    expect(dispatch).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(2001);
    expect(dispatch).toHaveBeenCalledTimes(3);

    stop();
  });

  it("roda os jobs na ordem da lista", async () => {
    const order: string[] = [];
    const stop = startJobs({
      intervalMs: 1000,
      jobs: [aJob(async () => order.push("prazos")), aJob(async () => order.push("eventos"))],
    });

    await vi.advanceTimersByTimeAsync(1000);

    expect(order).toEqual(["prazos", "eventos"]);
    stop();
  });

  it("depois de parar, não roda mais", async () => {
    const dispatch = vi.fn().mockResolvedValue(undefined);
    const stop = startJobs({ intervalMs: 1000, jobs: [aJob(dispatch)] });
    await vi.advanceTimersByTimeAsync(1000);

    stop();
    await vi.advanceTimersByTimeAsync(5000);

    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it("um erro é registrado com o nome do job e não para os próximos ciclos", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const dispatch = vi.fn().mockRejectedValueOnce(new Error("banco fora do ar")).mockResolvedValue(undefined);
    const stop = startJobs({ intervalMs: 1000, jobs: [aJob(dispatch, "entregar eventos")] });

    await vi.advanceTimersByTimeAsync(3000);

    expect(log).toHaveBeenCalledOnce();
    expect(log.mock.calls[0]![0]).toContain("entregar eventos");
    expect(dispatch).toHaveBeenCalledTimes(3);
    stop();
  });

  it("um job com erro não impede os outros do mesmo ciclo", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const failing = vi.fn().mockRejectedValue(new Error("falhou"));
    const next = vi.fn().mockResolvedValue(undefined);
    const stop = startJobs({ intervalMs: 1000, jobs: [aJob(failing), aJob(next)] });

    await vi.advanceTimersByTimeAsync(1000);

    expect(next).toHaveBeenCalledOnce();
    stop();
  });

  it("enquanto um ciclo não termina, os seguintes pulam", async () => {
    let finish: () => void = () => {};
    const dispatch = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const stop = startJobs({ intervalMs: 1000, jobs: [aJob(dispatch)] });

    await vi.advanceTimersByTimeAsync(5000);
    expect(dispatch).toHaveBeenCalledTimes(1);

    finish();
    await vi.advanceTimersByTimeAsync(1000);
    expect(dispatch).toHaveBeenCalledTimes(2);
    stop();
  });
});
