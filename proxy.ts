import { clerkMiddleware } from "@clerk/nextjs/server";

const isVercelProduction = process.env.VERCEL_ENV === "production";
const appOrigin = process.env.APP_ORIGIN;

if (isVercelProduction && !appOrigin) {
  throw new Error("APP_ORIGIN must be set for the Vercel production deployment");
}

export default clerkMiddleware(
  isVercelProduction && appOrigin ? { authorizedParties: [appOrigin] } : undefined,
);

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
    "/__clerk/(.*)",
  ],
};
