'use client';
import { useRouter } from 'next/navigation';

/** Vissza oda, ahonnan jöttél (pl. a Lezárt nézetbe), és csak ha nincs előzmény, akkor a megadott listára. */
export function BackButton({ href }: { href: string }) {
  const router = useRouter();
  return (
    <a className="iconbtn" href={href} aria-label="Vissza" onClick={(e) => {
      if (typeof window !== 'undefined' && window.history.length > 1 && document.referrer.startsWith(window.location.origin)) { e.preventDefault(); router.back(); }
    }}>‹</a>
  );
}
