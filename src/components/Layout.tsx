import React, { useState } from 'react';
import {
  BookOpen,
  Bot,
  CheckSquare,
  ClipboardCheck,
  FileArchive,
  FileText,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  Moon,
  Settings2,
  ShieldCheck,
  Sun,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import type { NavSection } from '../types';

interface LayoutProps {
  activeSection: NavSection;
  onNavigate: (section: NavSection) => void;
  pendingReviewCount: number;
  children: React.ReactNode;
}

interface NavItem {
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number;
}

export function Layout({
  activeSection,
  onNavigate,
  pendingReviewCount,
  children,
}: LayoutProps) {
  const { user, isAdmin, signInWithGoogle, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { showToast } = useToast();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const navItems: NavItem[] = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'books', label: 'Books', icon: BookOpen },
    { id: 'notes', label: 'Notes', icon: FileText },
    { id: 'mcqs', label: 'MCQs', icon: CheckSquare },
    { id: 'tests', label: 'Tests', icon: ClipboardCheck },
    { id: 'past_papers', label: 'Past Papers', icon: FileArchive },
    { id: 'zarha_ai', label: 'Zarha AI', icon: Bot },
    {
      id: 'admin',
      label: 'Admin Panel',
      icon: ShieldCheck,
      badge: isAdmin && pendingReviewCount > 0 ? pendingReviewCount : undefined,
    },
    { id: 'setup', label: 'Setup Guide', icon: Settings2 },
  ];

  const handleNav = (id: NavSection) => {
    onNavigate(id);
    setMobileMenuOpen(false);
  };

  const handleAuthClick = async () => {
    try {
      if (user) {
        await logout();
        showToast('Signed out', 'info');
      } else {
        const loggedIn = await signInWithGoogle();
        if (loggedIn) {
          showToast('Signed in successfully', 'success', loggedIn.email || undefined);
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Authentication cancelled';
      showToast('Sign-in failed', 'error', msg);
    }
  };

  const mobileBottomTabs: NavItem[] = [
    { id: 'dashboard', label: 'Home', icon: LayoutDashboard },
    { id: 'books', label: 'Books', icon: BookOpen },
    { id: 'mcqs', label: 'MCQs', icon: CheckSquare },
    { id: 'zarha_ai', label: 'Zarha AI', icon: Bot },
  ];

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[#F6F5FA] dark:bg-[#0D0A1A] text-slate-900 dark:text-violet-50 transition-colors duration-200">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 border-r border-slate-200/80 dark:border-violet-500/15 bg-white/85 dark:bg-[#130E24]/90 backdrop-blur-xl z-30">
        <div className="px-5 py-5 border-b border-slate-200/80 dark:border-violet-500/15">
          <div className="flex items-center gap-3">
            <img
              src="/src/assets/images/zarha_ai_avatar_1797138692616.jpg"
              alt="Portal Emblem"
              referrerPolicy="no-referrer"
              className="w-10 h-10 rounded-xl object-cover border border-violet-500/30 shrink-0"
            />
            <div className="min-w-0">
              <p className="font-display text-sm font-bold tracking-tight text-slate-900 dark:text-white truncate">
                PHARMACY TECH
              </p>
              <p className="text-xs text-violet-700 dark:text-violet-300/80 font-medium truncate">
                2nd Year (AR)
              </p>
            </div>
          </div>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Primary Navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNav(item.id)}
                className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-medium transition-all duration-150 whitespace-nowrap ${
                  active
                    ? 'bg-violet-600 text-white shadow-md shadow-violet-600/25'
                    : 'text-slate-700 dark:text-violet-200/80 hover:bg-violet-500/10 dark:hover:bg-violet-500/15 hover:text-violet-700 dark:hover:text-white'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge !== undefined && (
                  <span className="ml-2 text-xs font-mono font-semibold px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200/80 dark:border-violet-500/15 space-y-2">
          <div className="flex items-center justify-between gap-2 px-2 py-1.5">
            <span className="text-xs font-medium text-slate-500 dark:text-violet-300/70">
              Appearance
            </span>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle dark and light theme"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-violet-950/60 text-slate-700 dark:text-violet-200 hover:bg-violet-500/15 transition-colors"
            >
              {theme === 'dark' ? (
                <>
                  <Sun className="w-3.5 h-3.5" />
                  <span>Light</span>
                </>
              ) : (
                <>
                  <Moon className="w-3.5 h-3.5" />
                  <span>Dark</span>
                </>
              )}
            </button>
          </div>

          {user ? (
            <div className="p-2.5 rounded-xl bg-slate-100/80 dark:bg-violet-950/40 border border-slate-200 dark:border-violet-500/20">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-violet-50 truncate">
                    {user.displayName || user.email}
                  </p>
                  <p className="text-[11px] text-violet-600 dark:text-violet-300/80 truncate">
                    {isAdmin ? 'Verified Admin' : 'Student Account'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleAuthClick}
                  title="Sign out"
                  aria-label="Sign out"
                  className="p-2 rounded-lg text-slate-500 hover:text-rose-500 hover:bg-rose-500/10 transition-colors shrink-0"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleAuthClick}
              className="btn-outline-animated w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold text-violet-700 dark:text-violet-100"
            >
              <LogIn className="w-4 h-4" />
              <span>Sign In with Google</span>
            </button>
          )}
        </div>
      </aside>

      {/* Mobile Sticky Top Header */}
      <header className="lg:hidden sticky top-0 z-30 h-14 px-4 flex items-center justify-between gap-3 bg-white/85 dark:bg-[#130E24]/90 backdrop-blur-md border-b border-slate-200/80 dark:border-violet-500/15">
        <button
          type="button"
          onClick={() => handleNav('dashboard')}
          className="flex items-center gap-2.5 min-w-0 text-left"
        >
          <img
            src="/src/assets/images/zarha_ai_avatar_1797138692616.jpg"
            alt="Portal Emblem"
            referrerPolicy="no-referrer"
            className="w-8 h-8 rounded-lg object-cover border border-violet-500/30 shrink-0"
          />
          <span className="font-display text-sm font-bold text-slate-900 dark:text-white truncate">
            Pharmacy Tech (AR)
          </span>
        </button>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle theme"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-600 dark:text-violet-200 hover:bg-violet-500/10"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="Open navigation menu"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-700 dark:text-violet-100 hover:bg-violet-500/10"
          >
            <Menu className="w-5 h-5" />
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 lg:pl-64 pb-20 lg:pb-8">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
          {children}
        </div>
      </main>

      {/* Mobile Fixed Bottom Navigation */}
      <nav
        aria-label="Mobile Navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/90 dark:bg-[#130E24]/95 backdrop-blur-md border-t border-slate-200/80 dark:border-violet-500/20 pb-safe"
      >
        <div className="grid grid-cols-5 items-center h-14">
          {mobileBottomTabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeSection === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleNav(tab.id)}
                className={`flex flex-col items-center justify-center h-full gap-0.5 transition-colors ${
                  active
                    ? 'text-violet-600 dark:text-violet-300 font-semibold'
                    : 'text-slate-500 dark:text-violet-300/65'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="text-[10px] tracking-tight leading-none">{tab.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className={`flex flex-col items-center justify-center h-full gap-0.5 transition-colors ${
              ['notes', 'tests', 'past_papers', 'admin', 'setup'].includes(activeSection)
                ? 'text-violet-600 dark:text-violet-300 font-semibold'
                : 'text-slate-500 dark:text-violet-300/65'
            }`}
          >
            <Menu className="w-5 h-5" />
            <span className="text-[10px] tracking-tight leading-none">More</span>
          </button>
        </div>
      </nav>

      {/* Mobile Slide-Up Menu Drawer */}
      {mobileMenuOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex items-end bg-black/60 backdrop-blur-sm">
          <div className="w-full bg-white dark:bg-[#16102B] rounded-t-3xl border-t border-violet-500/25 p-5 max-h-[85vh] overflow-y-auto space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  PHARMACY TECHNICIAN 2ND YEAR (AR)
                </h2>
                <p className="text-xs text-slate-500 dark:text-violet-300/75">
                  All Sections & Admin Console
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close menu"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-violet-500/10"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNav(item.id)}
                    className={`flex items-center gap-2.5 px-3.5 py-3 rounded-xl text-sm font-medium min-h-[48px] text-left transition-colors ${
                      active
                        ? 'bg-violet-600 text-white'
                        : 'bg-slate-100 dark:bg-violet-950/50 text-slate-800 dark:text-violet-100'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="pt-2 border-t border-slate-200 dark:border-violet-500/20 flex items-center justify-between gap-3">
              {user ? (
                <>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold truncate">{user.displayName || user.email}</p>
                    <p className="text-[11px] text-violet-500 dark:text-violet-300">
                      {isAdmin ? 'Verified Admin' : 'Student Account'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleAuthClick}
                    className="btn-outline-animated px-4 py-2 rounded-xl text-xs font-semibold text-rose-500"
                  >
                    Sign Out
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={handleAuthClick}
                  className="w-full py-3 rounded-xl bg-violet-600 text-white text-sm font-semibold flex items-center justify-center gap-2"
                >
                  <LogIn className="w-4 h-4" />
                  <span>Sign In with Google</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
