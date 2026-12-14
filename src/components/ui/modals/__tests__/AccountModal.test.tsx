import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { AccountModal } from "../AccountModal";
import { useAccountStore } from "@/store/accountStore";
import { usePrivateLibraryStore } from "@/store/privateLibraryStore";

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (key: string) => key,
    locale: "en",
  }),
}));

describe("AccountModal (Release 5)", () => {
  beforeEach(() => {
    localStorage.clear();
    useAccountStore.setState({
      token: null,
      user: null,
      loading: false,
      error: null,
    });
    usePrivateLibraryStore.setState({
      items: [],
      syncing: false,
      lastSyncedAt: null,
      syncError: null,
    });
  });

  it("renders sign-in / sign-up / recovery controls and privacy notice", () => {
    render(<AccountModal isOpen={true} onClose={vi.fn()} />);

    expect(screen.getByText("account.noAccountRequiredNote")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "account.actions.signUp" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "account.actions.recover" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "account.tabs.privacy" }));
    expect(screen.getByText("privacy.notice.title")).toBeInTheDocument();
    expect(screen.getByText("privacy.notice.deviceOnlyDesc")).toBeInTheDocument();
    expect(screen.getByText("privacy.notice.cloudSyncDesc")).toBeInTheDocument();
    expect(screen.getByText("privacy.notice.deletionDesc")).toBeInTheDocument();
  });

  it("allows authoring a device-only custom text effect without an account", () => {
    render(<AccountModal isOpen={true} onClose={vi.fn()} initialTab="library" />);

    const nameInput = screen.getByPlaceholderText("Neon Cyan Glow");
    fireEvent.change(nameInput, { target: { value: "Midnight Neon" } });
    fireEvent.click(screen.getByRole("button", { name: "account.library.create" }));

    expect(usePrivateLibraryStore.getState().items).toHaveLength(1);
    expect(usePrivateLibraryStore.getState().items[0].name).toBe("Midnight Neon");
    expect(usePrivateLibraryStore.getState().items[0].syncMode).toBe("device-only");
    expect(screen.getByText("Midnight Neon")).toBeInTheDocument();
  });

  it("shows sign-out and account deletion controls when signed in", () => {
    useAccountStore.setState({
      token: "jwt-alice",
      user: { id: 1, username: "alice", email: "alice@example.com" },
    });

    render(<AccountModal isOpen={true} onClose={vi.fn()} />);
    expect(screen.getAllByText("alice").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "account.actions.signOut" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "account.actions.deleteAccount" }));
    expect(screen.getByText("account.deleteConfirm")).toBeInTheDocument();
  });

  it("toggles password visibility on sign-in / sign-up", () => {
    render(<AccountModal isOpen={true} onClose={vi.fn()} />);

    const passwordInput = screen.getByLabelText("account.fields.password") as HTMLInputElement;
    expect(passwordInput.type).toBe("password");

    fireEvent.click(screen.getByRole("button", { name: "account.actions.showPassword" }));
    expect(passwordInput.type).toBe("text");

    fireEvent.click(screen.getByRole("button", { name: "account.actions.hidePassword" }));
    expect(passwordInput.type).toBe("password");
  });
});
