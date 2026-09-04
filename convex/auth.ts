import GitHub from "@auth/core/providers/github";
import Google from "@auth/core/providers/google";
import { convexAuth } from "@convex-dev/auth/server";

const ALLOWED_REDIRECT_EXACT = ["https://recuerdos.juancasa.party"];

const ALLOWED_REDIRECT_PREFIXES = [
  "recuerdos://",
  "https://recuerdos.juancasa.party/",
  "http://localhost:",
];

export const { auth, signIn, signOut, store } = convexAuth({
  providers: [
    GitHub({
      clientId: process.env.AUTH_GITHUB_ID,
      clientSecret: process.env.AUTH_GITHUB_SECRET,
      // GitHub now sends this RFC 9207 issuer in authorization responses.
      issuer: "https://github.com/login/oauth",
    }),
    Google({
      clientId: process.env.AUTH_GOOGLE_ID,
      clientSecret: process.env.AUTH_GOOGLE_SECRET,
    }),
  ],
  callbacks: {
    async redirect({ redirectTo }) {
      console.info('[auth] validating OAuth redirect', {
        redirectTo: redirectTo.replace(/([?&]code=)[^&]*/g, '$1[redacted]'),
      });
      const isAllowed =
        ALLOWED_REDIRECT_EXACT.includes(redirectTo) ||
        ALLOWED_REDIRECT_PREFIXES.some((prefix) => redirectTo.startsWith(prefix));
      if (!isAllowed) {
        throw new Error(`Invalid redirectTo URI ${redirectTo}`);
      }
      return redirectTo;
    },
  },
});
