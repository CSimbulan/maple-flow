"use client";

import { createContext, useContext } from "react";
import type { RealtimeMode } from "@/lib/realtime";

export type RealtimeSettings = {
  mode: RealtimeMode;
  /** First part of every channel name (see channelNamespace on the server). */
  namespace: string;
  /** The signed-in user, left out of the board's viewers. */
  userId: string;
};

export const RealtimeContext = createContext<RealtimeSettings>({
  mode: "off",
  namespace: "local",
  userId: "",
});

export const useRealtime = () => useContext(RealtimeContext);
