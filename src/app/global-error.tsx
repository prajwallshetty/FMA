"use client";

export default function GlobalError({ retry }: { retry: () => void }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", textAlign: "center", padding: "4rem 1rem" }}>
        <h1>Something went wrong</h1>
        <p>The application could not be loaded. Your data has not been changed.</p>
        <button onClick={() => retry()}>Try again</button>
      </body>
    </html>
  );
}
