import { QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router";
import { App } from "./app/App";
import { MessageCenter } from "./shared/ui/MessageCenter";
import { notify } from "./shared/ui/messages";
import "./style.css";
import "./shared/assets/fonts.css";

const queryClient = new QueryClient({
  // One quick retry covers a dropped request; more only delays the error and its Retry button.
  defaultOptions: { queries: { retry: 1, retryDelay: 500 } },
  queryCache: new QueryCache({ onError: (error) => notify.error(error.message) }),
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
        <MessageCenter />
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>,
);
