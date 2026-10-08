import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { queueNamesFor, queueSuffixFor, mediaMaxBytes } from "../src/env";
import { makeEnv } from "./helpers";

describe("env helpers", () => {
  it("derives per-env queue suffixes", () => {
    expect(queueSuffixFor("development")).toBe("");
    expect(queueSuffixFor("staging")).toBe("-staging");
    expect(queueSuffixFor("production")).toBe("-prod");
    expect(queueSuffixFor("weird")).toBe("");
  });

  it("names the connector queues per env (dispatch keys)", () => {
    expect(queueNamesFor("development")).toEqual({
      tgIn: "flenq-connector-telegram-in",
      tgOut: "flenq-connector-telegram-out",
      alerts: "flenq-connector-telegram-alerts",
    });
    expect(queueNamesFor("staging")).toEqual({
      tgIn: "flenq-connector-telegram-in-staging",
      tgOut: "flenq-connector-telegram-out-staging",
      alerts: "flenq-connector-telegram-alerts-staging",
    });
    expect(queueNamesFor("production")).toEqual({
      tgIn: "flenq-connector-telegram-in-prod",
      tgOut: "flenq-connector-telegram-out-prod",
      alerts: "flenq-connector-telegram-alerts-prod",
    });
  });

  it("caps inbound media and falls back to 20 MiB on bad vars", () => {
    expect(mediaMaxBytes(makeEnv())).toBe(20 * 1024 * 1024);
    expect(mediaMaxBytes(makeEnv({ MEDIA_MAX_BYTES: "1048576" }))).toBe(1048576);
    expect(mediaMaxBytes(makeEnv({ MEDIA_MAX_BYTES: "garbage" }))).toBe(20 * 1024 * 1024);
    expect(mediaMaxBytes(makeEnv({ MEDIA_MAX_BYTES: "-5" }))).toBe(20 * 1024 * 1024);
  });
});