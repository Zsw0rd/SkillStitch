import type {} from "react/canary";
import { cache } from "react";
import { createClient } from "./server";

// The shared layout and its page verify the same session once per server render.
export const getLearnerSession = cache(async () => {
  const client = await createClient();
  const { data: { user }, error } = await client.auth.getUser();
  return { client, user: error ? null : user };
});
