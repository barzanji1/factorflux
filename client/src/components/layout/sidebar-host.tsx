import { createContext, useCallback, useContext, useState, type ComponentType, type ReactNode } from "react";

const SidebarHosted = createContext<((sidebar: ComponentType) => () => void) | null>(null);
export const useSidebarHosted = () => useContext(SidebarHosted);

export interface StaffHeaderProps {
  title: string;
  subtitle?: string;
  group?: string;
  neu?: boolean;
  actions?: ReactNode;
}
type HeaderSlot = { update(props: StaffHeaderProps): void; release(): void };
const HeaderHosted = createContext<((component: ComponentType<StaffHeaderProps>, props: StaffHeaderProps) => HeaderSlot) | null>(null);
export const useHeaderHosted = () => useContext(HeaderHosted);

/** The desktop rail belongs to the session, not to a disposable route page. */
export function StaffSidebarHost({ children, enabled }: { children: ReactNode; enabled: boolean }) {
  const [Sidebar, setSidebar] = useState<ComponentType | null>(null);
  const [header, setHeader] = useState<{ owner: symbol; Component: ComponentType<StaffHeaderProps>; props: StaffHeaderProps } | null>(null);
  const register = useCallback((component: ComponentType) => {
    // The route already imported the rail. Register that exact component
    // synchronously, without pulling staff code into the login entry bundle.
    setSidebar((previous: ComponentType | null) => previous ?? component);
    // Route cleanup must not revoke session-owned chrome. In particular, chat
    // and a suspended destination can temporarily have no page-owned slot.
    return () => {};
  }, []);
  const registerHeader = useCallback((Component: ComponentType<StaffHeaderProps>, props: StaffHeaderProps) => {
    const owner = Symbol("staff-header");
    setHeader({ owner, Component, props });
    return {
      update(next: StaffHeaderProps) {
        setHeader(previous => previous?.owner === owner ? { ...previous, props: next } : previous);
      },
      // Retain the live header between owners. A stale cleanup must never
      // remove a newer page's toolbar or destroy notification/search state.
      release() {},
    };
  }, []);
  const Header = header?.Component;
  return (
    <div className="flex min-h-0 min-w-0 flex-1" data-staff-frame>
      {enabled && Sidebar && <Sidebar />}
      <SidebarHosted.Provider value={enabled ? register : null}>
        <HeaderHosted.Provider value={enabled ? registerHeader : null}>
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            {enabled && Header && header && <Header {...header.props} />}
            {children}
          </div>
        </HeaderHosted.Provider>
      </SidebarHosted.Provider>
    </div>
  );
}
