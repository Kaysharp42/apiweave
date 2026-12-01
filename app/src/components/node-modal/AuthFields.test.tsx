import { describe, expect, test } from "vitest";
import { render, screen } from "@testing-library/react";
import { JwtAuthFields } from "./JwtAuthFields";
import { OAuth2AuthFields } from "./OAuth2AuthFields";
import type { JwtAuthConfig, OAuth2AuthConfig } from "../../types";

const jwtConfig: JwtAuthConfig = {
  algorithm: "HS256",
  secret: "",
  payload: "{}",
  header: "",
  headerName: "Authorization",
  prefix: "Bearer",
};

const oauthConfig: OAuth2AuthConfig = {
  grantType: "client_credentials",
  tokenUrl: "",
  clientId: "",
  clientSecret: "",
  clientAuth: "basic",
};

describe("auth fields name their option menus", () => {
  test("JWT's algorithm menu is named by its field", () => {
    render(<JwtAuthFields config={jwtConfig} onChange={() => {}} />);
    expect(
      screen.getByRole("button", { name: "Algorithm: HS256 (shared secret)" }),
    ).toBeInTheDocument();
  });

  test("OAuth2's grant and client-authentication menus are named by their fields", () => {
    render(<OAuth2AuthFields config={oauthConfig} onChange={() => {}} />);
    expect(
      screen.getByRole("button", { name: "Grant type: Client credentials" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Client authentication: Basic auth header",
      }),
    ).toBeInTheDocument();
  });
});
