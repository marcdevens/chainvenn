import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto max-w-md px-6 py-24">
      <h1 className="text-3xl font-black">That matchup isn’t on the map</h1>
      <p className="mt-3 text-muted">
        One of those chains isn’t in ChainVenn’s data. It may be a national chain, too small, or its store locator isn’t
        covered yet.
      </p>
      <Link href="/" className="mt-6 inline-block rounded-md bg-ink px-4 py-2 font-semibold text-white">
        Pick two chains
      </Link>
    </main>
  );
}
