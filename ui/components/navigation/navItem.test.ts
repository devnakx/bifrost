import { describe, expect, it } from "vitest";

import { filterEnterpriseOnlyNavItems, type NavItem } from "./navItem";

const Icon = () => null;
const nav = (title: string, extra: Partial<NavItem> = {}): NavItem => ({
	id: title.toLowerCase(),
	title,
	url: `/${title.toLowerCase()}`,
	icon: Icon,
	hasAccess: true,
	...extra,
});

describe("filterEnterpriseOnlyNavItems", () => {
	it("hides enterprise-only entries outside enterprise", () => {
		const items = [nav("Observability"), nav("Alerting", { enterpriseOnly: true })];

		expect(filterEnterpriseOnlyNavItems(items, false).map((item) => item.title)).toEqual(["Observability"]);
		expect(filterEnterpriseOnlyNavItems(items, true).map((item) => item.title)).toEqual(["Observability", "Alerting"]);
	});

	it("hides enterprise-only sub-items and keeps their OSS siblings", () => {
		const governance = nav("Governance", {
			subItems: [nav("Virtual Keys"), nav("Users", { enterpriseOnly: true }), nav("Teams")],
		});

		const [visibleGovernance] = filterEnterpriseOnlyNavItems([governance], false);

		expect(visibleGovernance.subItems?.map((item) => item.title)).toEqual(["Virtual Keys", "Teams"]);
	});

	it("drops a group when every one of its children is enterprise-only", () => {
		const items = [
			nav("Guardrails", {
				subItems: [nav("Rules", { enterpriseOnly: true }), nav("Providers", { enterpriseOnly: true })],
			}),
			nav("Models"),
		];

		expect(filterEnterpriseOnlyNavItems(items, false).map((item) => item.title)).toEqual(["Models"]);
	});

	it("keeps nested enterprise entries untouched for enterprise builds", () => {
		const items = [nav("Governance", { subItems: [nav("Users", { enterpriseOnly: true })] })];

		expect(filterEnterpriseOnlyNavItems(items, true)).toEqual(items);
	});
});