export type TestSupabaseFactory = {
  createAdminClient: () => unknown;
  createClient: () => Promise<unknown>;
};

declare global {
  var __pay2unlockSupabaseMock: TestSupabaseFactory | undefined;
}

export function createAdminClient() {
  if (!globalThis.__pay2unlockSupabaseMock) {
    throw new Error("Test Supabase mock is not initialized.");
  }
  return globalThis.__pay2unlockSupabaseMock.createAdminClient();
}

export async function createClient() {
  if (!globalThis.__pay2unlockSupabaseMock) {
    throw new Error("Test Supabase mock is not initialized.");
  }
  return globalThis.__pay2unlockSupabaseMock.createClient();
}
