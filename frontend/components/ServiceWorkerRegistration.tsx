"use client";

import { useEffect } from "react";
import * as Sentry from "@sentry/nextjs";

export default function ServiceWorkerRegistration() {
  useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
      return;
    }
    navigator.serviceWorker
      .register("/sw.js")
      .catch((error: unknown) => {
        if (process.env.NODE_ENV === "production") {
          Sentry.captureException(error, {
            level: "warning",
            tags: {
              component: "ServiceWorkerRegistration",
              operation: "register",
            },
          });
          return;
        }

        console.warn("Service worker registration failed:", error);
      });
  }, []);

  return null;
}
