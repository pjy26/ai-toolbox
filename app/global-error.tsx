"use client";

import { useEffect } from "react";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[amara] Global error", error?.digest || error?.name || "unknown");
  }, [error]);

  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "grid",
          placeItems: "center",
          padding: 24,
          background: "#F8F5EF",
          color: "#282621",
          fontFamily: '"PingFang SC", "Microsoft YaHei", system-ui, sans-serif',
        }}
      >
        <main
          role="alert"
          style={{
            width: "min(100%, 460px)",
            padding: "36px 28px",
            border: "1px solid #D8CFC2",
            background: "#FFFDF8",
            boxShadow: "8px 8px 0 #E9E1D6",
          }}
        >
          <p style={{ margin: 0, fontSize: 12, fontWeight: 600, letterSpacing: "0.18em", textTransform: "uppercase", color: "#A34F3D" }}>
            Amavey
          </p>
          <h1 style={{ margin: "14px 0 0", fontSize: 28, fontWeight: 500, lineHeight: 1.25 }}>
            Something went wrong · 页面遇到了一点意外
          </h1>
          <p style={{ margin: "14px 0 0", color: "#6E685F", fontSize: 14, lineHeight: 1.8 }}>
            Your conversations and memories are safe. Try reloading, or return home.
            <br />
            你的对话和记忆都安全保存着，可以重新尝试或返回首页。
          </p>
          <div style={{ marginTop: 24, display: "flex", flexWrap: "wrap", gap: 12 }}>
            <button
              type="button"
              onClick={reset}
              style={{
                minHeight: 44,
                padding: "0 20px",
                border: "none",
                borderRadius: 10,
                background: "#A34F3D",
                color: "#FFFDF8",
                fontSize: 14,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Try again · 重试
            </button>
            <a
              href="/"
              style={{
                minHeight: 44,
                padding: "0 20px",
                display: "inline-flex",
                alignItems: "center",
                border: "1px solid #CFC5B7",
                borderRadius: 10,
                color: "#49453E",
                textDecoration: "none",
                fontSize: 14,
                fontWeight: 600,
              }}
            >
              Home · 首页
            </a>
          </div>
        </main>
      </body>
    </html>
  );
}
