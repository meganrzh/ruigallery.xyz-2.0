import React, { Suspense } from 'react';
import { ArchiveProvider } from './context/ArchiveContext';
import { Navigation } from './components/Navigation';
import { RuiHero } from './components/RuiHero';
import { HomepageCalligraphyOverlay } from './components/HomepageCalligraphyOverlay';
import { CuratedEditorialGrid } from './components/CuratedEditorialGrid';
import { LaboratoryView } from './components/LaboratoryView';
import { CollectionDetail } from './components/CollectionDetail';
import { StudyDetail } from './components/StudyDetail';
import { EntryDetail } from './components/EntryDetail';
import { ArchiveIndexTable } from './components/ArchiveIndexTable';
import { AboutView } from './components/AboutView';
import { AdminDashboard } from './components/AdminDashboard';
import { Footer } from './components/Footer';
import { useHashRouterWithScrollRestoration } from './utils/routeScrollManager';

const DevHomepageCalligraphyStudio = import.meta.env.DEV
  ? React.lazy(() => import('./components/DevHomepageCalligraphyStudio'))
  : null;

const MainApp: React.FC = () => {
  const { currentView, navigate: handleNavigate } = useHashRouterWithScrollRestoration();

  return (
    <div className="min-h-screen flex flex-col bg-[#FBFBFA] text-[#141413]">
      {/* Global Minimalist Navigation */}
      <Navigation currentView={currentView} onNavigate={handleNavigate} />

      {/* Main Content Body */}
      <main className="flex-1">
        {currentView.page === 'home' && (
          <div className="relative overflow-x-clip">
            {DevHomepageCalligraphyStudio ? (
              <Suspense fallback={<HomepageCalligraphyOverlay />}>
                <DevHomepageCalligraphyStudio />
              </Suspense>
            ) : (
              <HomepageCalligraphyOverlay />
            )}
            <RuiHero onNavigate={handleNavigate} />
            <CuratedEditorialGrid onNavigate={handleNavigate} />
          </div>
        )}

        {currentView.page === 'work' && (
          <EntryDetail key={currentView.slug} slug={currentView.slug} onNavigate={handleNavigate} />
        )}

        {currentView.page === 'laboratory' && (
          <LaboratoryView onNavigate={handleNavigate} filterThreadId={currentView.filterThreadId} />
        )}

        {currentView.page === 'collection' && (
          <CollectionDetail key={currentView.slug} slug={currentView.slug} onNavigate={handleNavigate} />
        )}

        {currentView.page === 'study' && (
          <StudyDetail key={currentView.slug} slug={currentView.slug} onNavigate={handleNavigate} />
        )}

        {currentView.page === 'entry' && (
          <EntryDetail key={currentView.slug} slug={currentView.slug} onNavigate={handleNavigate} />
        )}

        {currentView.page === 'archive' && (
          <ArchiveIndexTable
            onNavigate={handleNavigate}
            initialThread={currentView.initialThread}
            initialCollection={currentView.initialCollection}
          />
        )}

        {currentView.page === 'about' && (
          <AboutView onNavigate={handleNavigate} />
        )}

        {currentView.page === 'admin' && (
          <AdminDashboard onNavigate={handleNavigate} subTab={currentView.subTab} />
        )}
      </main>

      {/* Global Archival Footer */}
      <Footer onNavigate={handleNavigate} />
    </div>
  );
};

export default function App() {
  return (
    <ArchiveProvider>
      <MainApp />
    </ArchiveProvider>
  );
}
