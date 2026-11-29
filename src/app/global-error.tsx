"use client";

import { BRAND, BRAND_GRADIENT } from "@/brand";

/**
 * Last resort when the root layout itself fails: it replaces the whole document, so it has its
 * own <html> and <body> and plain styles (no MUI theme or fonts are loaded here).
 */
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100dvh",
          display: "grid",
          placeItems: "center",
          background: "#f5f5f5",
          fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
          color: "#222",
        }}
      >
        <title>Something Went Wrong · Maple Flow</title>
        <main
          style={{
            background: "#fff",
            borderRadius: 8,
            borderTop: "6px solid transparent",
            borderImage: `${BRAND_GRADIENT} 1`,
            boxShadow: "0 2px 8px rgba(0,0,0,0.15)",
            padding: 32,
            maxWidth: 400,
            margin: 16,
            textAlign: "center",
          }}
        >
          <h1 style={{ color: BRAND.red, fontSize: 24, margin: "0 0 8px" }}>
            Something Went Wrong
          </h1>
          <p style={{ color: "#555", margin: "0 0 24px" }}>
            Maple Flow couldn&apos;t load. Try again in a moment.
          </p>
          <button
            type="button"
            onClick={() => retry()}
            style={{
              background: BRAND.red,
              color: "#fff",
              border: 0,
              borderRadius: 4,
              padding: "10px 22px",
              fontSize: 15,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Try Again
          </button>
        </main>
      </body>
    </html>
  );
}
