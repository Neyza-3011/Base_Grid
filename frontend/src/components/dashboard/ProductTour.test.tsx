import { describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToString } from "react-dom/server";
import { ProductTour, TOUR_STEPS } from "./ProductTour";

describe("ProductTour", () => {
  it("renders the first step with accessible dialog semantics and a skip action", () => {
    const html = renderToString(
      React.createElement(ProductTour, { open: true, onClose: vi.fn(), onNavigate: vi.fn() }),
    );

    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-labelledby="product-tour-title"');
    expect(html).toContain("Organizza la giornata");
    expect(html).toContain("Salta guida");
    expect(html).toContain("Apri dashboard");
    expect(html).toContain("Controlla gli interventi da gestire");
    expect(html).toContain("Passaggio");
    expect(html).toContain(" di ");
  });

  it("defines actionable materials, profile and honest billing guidance across the tour steps", () => {
    const titles = TOUR_STEPS.map((step) => step.title);
    const billingStep = TOUR_STEPS.find((step) => step.title === "Consulta piani e abbonamento");

    expect(titles).toContain("Registra materiali e consumi");
    expect(titles).toContain("Controlla profilo e impostazioni personali");
    expect(billingStep?.description).toContain("checkout online non è configurato");
    expect(billingStep?.description).toContain(
      "non puoi avviare pagamenti né attivare un abbonamento",
    );
    expect(billingStep?.actions.join(" ")).toContain("Non considerare un piano attivo");
  });

  it("does not render while closed", () => {
    const html = renderToString(
      React.createElement(ProductTour, { open: false, onClose: vi.fn(), onNavigate: vi.fn() }),
    );

    expect(html).toBe("");
  });
});
