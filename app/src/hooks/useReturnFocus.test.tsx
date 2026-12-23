// @vitest-environment jsdom
import "../__tests__/setup";
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { expect, it } from "vitest";
import useOnboardingStore from "../stores/OnboardingStore";
import { useReturnFocus } from "./useReturnFocus";

function Page() {
  useReturnFocus("fallback");
  return (
    <button type="button" id="fallback">
      What&apos;s new
    </button>
  );
}

it("focuses the fallback once the onboarding state has loaded without the control", () => {
  useOnboardingStore.setState({ onboarding: null });
  render(
    <MemoryRouter initialEntries={[{ pathname: "/", state: { focusId: "removed" } }]}>
      <Page />
    </MemoryRouter>,
  );
  expect(document.body).toHaveFocus();

  act(() => useOnboardingStore.setState({ onboarding: { setupPending: false, release: null, savedSettings: [] } }));
  expect(screen.getByRole("button")).toHaveFocus();
});
