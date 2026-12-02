/** Azonnali váz, amíg a szerver összeállítja az oldalt – mobilon koppintás után rögtön látszik, hogy tölt. */
export default function Loading() {
  return (
    <div className="skeleton" aria-busy="true" aria-label="Betöltés…">
      <header className="topbar"><div className="topbar-row"><span className="sk sk-title" /></div></header>
      <div className="stack" style={{ padding: '12px 0' }}>
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="card stack" style={{ gap: 8 }}>
            <span className="sk" style={{ width: '60%' }} />
            <span className="sk" style={{ width: '90%' }} />
            <span className="sk" style={{ width: '40%' }} />
          </div>
        ))}
      </div>
    </div>
  );
}
