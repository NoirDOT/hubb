// ─── ErrorBoundary ─────────────────────────────────────────────────────────
//
// A React error boundary that catches render errors from any child component
// and shows a friendly "This section failed to load" card with a Retry button
// instead of silently unmounting the page and falling back to the homepage
// (which is what happened before this boundary was added — the routing code
// was always correct, but a heavy Turbopack chunk that OOM'd on the 3.9 GB
// sandbox would throw during render and the page would silently "redirect"
// back to Hub).
//
// Wrap any renderContent() output with this:
//
//   <ErrorBoundary key={`${activeProject}-${activeSection}`}>
//     {renderContent(...)}
//   </ErrorBoundary>
//
// The `key` prop is important — changing it remounts the boundary and clears
// the error state when the user navigates to a different project/section.

import * as React from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface ErrorBoundaryProps {
  children: React.ReactNode;
  /** Optional key — changing it resets the boundary. */
  resetKey?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error?: Error;
}

export class ErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: undefined };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error(
      "[ErrorBoundary] section failed to render:",
      error?.message ?? error,
      info?.componentStack ?? "",
    );
  }

  handleRetry = (): void => {
    this.setState({ hasError: false, error: undefined });
  };

  render(): React.ReactNode {
    if (this.state.hasError) {
      const errMsg = this.state.error?.message || "Unknown render error";
      return (
        <div className="flex items-center justify-center p-6 min-h-[60vh]">
          <Card className="max-w-md w-full">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <AlertTriangle className="h-4 w-4 text-amber-500" />
                This section failed to load
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-muted-foreground">
                The page chunk threw an error during render. This is most
                commonly a Turbopack out-of-memory on the sandbox when compiling
                a heavy route chunk — refresh the page or retry below. On a
                local machine with more RAM this should not happen.
              </p>
              <pre className="text-[11px] bg-muted/40 border border-border p-2 rounded overflow-x-auto whitespace-pre-wrap break-words">
                {errMsg}
              </pre>
              <div className="flex gap-2">
                <Button
                  onClick={this.handleRetry}
                  size="sm"
                  variant="default"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Retry
                </Button>
                <Button
                  onClick={() => {
                    if (typeof window !== "undefined") window.location.reload();
                  }}
                  size="sm"
                  variant="outline"
                >
                  Reload page
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      );
    }
    return this.props.children;
  }
}

export default ErrorBoundary;
