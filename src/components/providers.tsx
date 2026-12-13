"use client";

import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SessionProvider } from "@/components/auth/SessionProvider";

// Note: theming is handled by useTheme (src/hooks/useTheme.ts) plus the
// pre-paint script in layout.tsx — there is no second theme provider here.
// A second provider used to fight the hook over the `dark` class, which made
// the toggle look dead on the first click and reset the mode on refresh.

export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            refetchOnWindowFocus: false,
            retry: 1,
            staleTime: 60 * 1000,
          },
        },
      })
  );

  return (
    <SessionProvider>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    </SessionProvider>
  );
}
