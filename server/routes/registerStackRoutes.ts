import type { Express, Request, Response } from "express";
import type { DeckService } from "../deckService.js";
import type { StackComponentId } from "../../types/stack.js";

const ALLOWED: StackComponentId[] = ["images", "sparkrun", "scripts"];

function parseComponents(raw: unknown): StackComponentId[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: StackComponentId[] = [];
  for (const x of raw) {
    if (typeof x === "string" && (ALLOWED as string[]).includes(x)) {
      out.push(x as StackComponentId);
    }
  }
  return out.length ? out : undefined;
}

function httpError(res: Response, e: unknown): void {
  const err = e as { status?: number; message?: string };
  const status = typeof err.status === "number" ? err.status : 500;
  res.status(status).json({
    error: e instanceof Error ? e.message : String(e),
  });
}

export function registerStackRoutes(app: Express, deck: DeckService): void {
  app.get("/api/stack/status", async (req: Request, res: Response) => {
    try {
      const force =
        req.query.refresh === "1" ||
        req.query.refresh === "true" ||
        req.query.refresh === "yes";
      const status = await deck.stack.getStatus(force);
      res.json(status);
    } catch (e) {
      httpError(res, e);
    }
  });

  app.get("/api/stack/job", (_req: Request, res: Response) => {
    res.json(deck.stack.getJob());
  });

  app.post("/api/stack/update", async (req: Request, res: Response) => {
    try {
      const body = (req.body ?? {}) as {
        components?: unknown;
        includeScripts?: unknown;
      };
      const job = await deck.stack.startUpdate({
        components: parseComponents(body.components),
        includeScripts: body.includeScripts === true,
      });
      res.json(job);
    } catch (e) {
      httpError(res, e);
    }
  });

  app.post("/api/stack/rollback", async (_req: Request, res: Response) => {
    try {
      const job = await deck.stack.startRollback();
      res.json(job);
    } catch (e) {
      httpError(res, e);
    }
  });

  app.post("/api/stack/cancel", (_req: Request, res: Response) => {
    res.json(deck.stack.cancel());
  });
}
