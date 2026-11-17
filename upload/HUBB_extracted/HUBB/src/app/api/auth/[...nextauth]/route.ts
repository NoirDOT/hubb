import NextAuth from "next-auth";
import { authOptions } from "@/lib/auth";

// NextAuth v4 App Router pattern: instantiate the handler once with the
// shared authOptions, then re-export it as both GET and POST so Next.js
// App Router can dispatch /api/auth/* (signin, signout, session, csrf, ...)
// to the same handler.
const handler = NextAuth(authOptions);

export { handler as GET, handler as POST };
