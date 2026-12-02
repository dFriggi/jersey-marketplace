import cookieParser from "cookie-parser";
import express from "express";
import { errorHandler } from "./core/http/error-handler";
import { catalogRouter } from "./modules/catalog";
import { dealsRouter } from "./modules/deals";
import { proposalsRouter } from "./modules/trading";
import { usersRouter } from "./modules/users";
import { walletRouter } from "./modules/wallet";

export function createApp() {
  const app = express();

  app.use(express.json());

  app.use(cookieParser());

  app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.use(usersRouter);
  app.use(catalogRouter);
  app.use(walletRouter);
  app.use(proposalsRouter);
  app.use(dealsRouter);

  app.use(errorHandler);

  return app;
}
