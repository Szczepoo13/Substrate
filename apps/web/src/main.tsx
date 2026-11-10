import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import App from "./App";
import "./index.css";

// apply the theme before first paint to avoid a flash
try {
  const q = new URLSearchParams(window.location.search).get("theme");
  const s = q === "light" || q === "dark" ? q : localStorage.getItem("substrate-theme");
  const dark = s ? s === "dark" : window.matchMedia?.("(prefers-color-scheme: dark)").matches;
  document.documentElement.classList.toggle("dark", !!dark);
} catch {
  // storage unavailable: CSS default (light) until the app mounts
}

const qc = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
