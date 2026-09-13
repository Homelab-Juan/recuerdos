import GitHub from "@auth/core/providers/github";
import Google from "@auth/core/providers/google";
import { Password } from "@convex-dev/auth/providers/Password";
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
    // Dev-only credential login for automated tests (Playwright setup,
    // axe-check). Registered only when the backend deployment opts in via
    // AUTH_DEV_TEST_LOGIN_ENABLED=1 (set on the dev deployment, never on
    // prod). Coexists with the OAuth providers above: same session/JWT
    // issuance, same `api.users.viewer` verification, same guarded routes.
    // The client additionally gates every reference behind the build-time
    // __DEV__ flag, so production bundles contain no path to this provider.
    ...(process.env.AUTH_DEV_TEST_LOGIN_ENABLED === "1"
      ? [
          Password({
            profile(params) {
              const email =
                typeof params.email === "string"
                  ? params.email
                  : "dev-test@recuerdos.local";
              return { email, name: "Recuerdos Dev Test" };
            },
          }),
        ]
      : []),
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
