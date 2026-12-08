import { Links, Meta, Outlet, Scripts, ScrollRestoration, isRouteErrorResponse } from 'react-router';

import type { Route } from './+types/root';
import './app.css';

export function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>purpleUMe video call (React Router)</title>
        <Meta />
        <Links />
      </head>
      <body>
        <main>
          <h1>Video call</h1>
          {children}
        </main>
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App() {
  return <Outlet />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  const message = isRouteErrorResponse(error) ? `${error.status} ${typeof error.data === 'string' ? error.data : error.statusText}` : 'Something went wrong.';
  return (
    <>
      <p className="error">{message}</p>
      <a href="/">Back to the lobby</a>
    </>
  );
}
