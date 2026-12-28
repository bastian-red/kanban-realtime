import { credentialsSchema, sessionUserSchema, type SessionUser } from '@kan/shared';
import { visitorHeaders } from '@kan/shared/server';
import NextAuth, { CredentialsSignin } from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import { headers } from 'next/headers';

import { ApiError, apiRequest } from './lib/api';
import { authSecret } from './lib/config';
import { endpoints } from './lib/endpoints';

/** Not a wrong password. The form reads `code`, and tells the person to wait instead. */
class SignInUnavailable extends CredentialsSignin {
  constructor(tooMany: boolean) {
    super();
    this.code = tooMany ? 'too_many' : 'unavailable';
  }
}

/**
 * The session, and the one place a password is ever handled.
 *
 * The split of responsibility with `apps/api` is deliberate and worth stating,
 * because it is the reason this file is short. The API owns the user table, the
 * scrypt hash and the comparison; it exposes `POST /auth/login`, which answers
 * either a `SessionUser` or a 401. This file owns the cookie. Nothing here
 * hashes, compares or stores a credential -- it forwards one, once, and keeps the
 * answer.
 *
 * The token is a JWT rather than a database session for the same reason: a
 * database session would need this app to hold a connection to Postgres, and the
 * whole point of the service-token design is that the web tier talks to the API
 * and the gateway and to nothing else.
 *
 * `trustHost: true` because the app is only ever reached over a host it was
 * configured with (`AUTH_URL`), never behind an unknown proxy. Without it Auth.js
 * refuses to run outside Vercel and the failure is a 500 with no useful message.
 */

/**
 * How a wrong password fails.
 *
 * Auth.js turns anything thrown out of `authorize` into a generic
 * `CredentialsSignin`, so the reason never reaches the browser, which is correct:
 * "no such account" and "wrong password" are the same answer to anyone who is not
 * the account holder. Returning `null` produces exactly that.
 */
async function verifyCredentials(raw: unknown): Promise<SessionUser | null> {
  const parsed = credentialsSchema.safeParse(raw);
  if (!parsed.success) return null;

  try {
    return await apiRequest(endpoints.login, sessionUserSchema, {
      method: 'POST',
      json: parsed.data,
      headers: visitorHeaders(await headers(), authSecret()),
    });
  } catch (error) {
    // A 401 is a wrong password and is not worth a log line. Anything else is the
    // API being unreachable or answering something the contract rejects, which is
    // an operational fault the reader of the logs needs to see, and nothing the
    // person at the form can fix by typing the password again.
    if (!(error instanceof ApiError) || error.status !== 401) {
      console.error('[auth] sign-in could not be completed:', error);
      throw new SignInUnavailable(error instanceof ApiError && error.status === 429);
    }
    return null;
  }
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  trustHost: true,
  session: { strategy: 'jwt' },
  // Auth.js's own sign-in page is never rendered: the app has one that matches
  // the rest of it, and an unstyled framework page is a visible seam.
  pages: { signIn: '/login', error: '/login' },
  providers: [
    Credentials({
      // Declared so Auth.js knows which fields the credentials callback carries.
      // The real validation is `credentialsSchema` above; this is metadata.
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
      },
      authorize: (raw) => verifyCredentials(raw),
    }),
  ],
  callbacks: {
    /**
     * `user` is only populated on the sign-in pass; every later call gets the
     * token alone. Parsing rather than casting is what makes the type in
     * `types/next-auth.d.ts` true: a response that has drifted from the contract
     * produces no session instead of a session whose `name` is undefined -- and
     * `name` is not cosmetic here, it is a claim in the service token and the
     * actor on every activity line the board broadcasts.
     */
    jwt({ token, user }) {
      if (!user) return token;
      const parsed = sessionUserSchema.safeParse(user);
      if (!parsed.success) return null;
      token.kan = parsed.data;
      return token;
    },
    session({ session, token }) {
      const parsed = sessionUserSchema.safeParse(token.kan);
      // No user rather than a half-built one. Every caller of `currentUser()`
      // treats a missing user as "not signed in", which is the safe reading; a
      // session carrying an object with undefined fields would render a board
      // header for nobody and mint a token with an empty `sub`.
      if (!parsed.success) return { ...session, user: undefined as never };
      return { ...session, user: parsed.data };
    },
  },
});
