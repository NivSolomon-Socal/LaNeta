export default function DashboardLoading() {
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black">
      <div className="text-center animate-pulse px-4">
        <div className="text-5xl xs:text-6xl sm:text-8xl font-black text-transparent bg-clip-text bg-gradient-to-r from-accent-primary to-accent-premium mb-3 xs:mb-4">
          LA NETA
        </div>
        <p className="text-text-muted text-base xs:text-lg tracking-wide">Entrando...</p>
      </div>
    </div>
  )
}
