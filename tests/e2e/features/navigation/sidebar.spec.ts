import { expect, test } from '../../core/fixtures/base.fixture'

// Each SidebarPage helper must reach its page by clicking through the sidebar,
// including links that sit inside a collapsed group.
test.describe('Sidebar navigation', () => {
  const cases = [
    { name: 'providers', go: 'goToProviders', path: '/workspace/providers' },
    { name: 'virtual keys', go: 'goToVirtualKeys', path: '/workspace/governance/virtual-keys' },
    { name: 'logs', go: 'goToLogs', path: '/workspace/logs' },
    { name: 'MCP catalog', go: 'goToMCPClients', path: '/workspace/mcp-registry' },
    { name: 'plugins', go: 'goToPlugins', path: '/workspace/plugins' },
    { name: 'config', go: 'goToConfig', path: '/workspace/config/client-settings' },
  ] as const

  for (const c of cases) {
    test(`reaches ${c.name} from the dashboard`, async ({ page, sidebarPage }) => {
      await page.goto('/workspace/dashboard')
      await sidebarPage[c.go]()
      // Compare the whole pathname: a suffix match would accept a redirect such as /login?goto=<path>.
      await expect.poll(() => new URL(page.url()).pathname).toBe(c.path)
    })
  }

  // The OSS build has no enterprise pages, so their upsell entries must stay out
  // of the sidebar even though every RBAC check passes (the fallback grants all).
  test('keeps enterprise-only pages out of the sidebar', async ({ page, sidebarPage }) => {
    await page.goto('/workspace/dashboard')
    await expect(sidebarPage.groupButton('models')).toBeVisible()

    for (const slug of ['alerting', 'guardrails', 'edge-control', 'cluster', 'adaptive-routing']) {
      await expect(sidebarPage.groupButton(slug)).toHaveCount(0)
    }

    await sidebarPage.groupButton('models').click()
    await expect(sidebarPage.subItemLink('circuit-breaker')).toHaveCount(0)

    await sidebarPage.groupButton('governance').click()
    for (const slug of ['org-chart', 'users', 'business-units', 'user-provisioning', 'rbac', 'access-profiles', 'projects', 'audit-logs']) {
      await expect(sidebarPage.subItemLink(slug)).toHaveCount(0)
    }
    await expect(sidebarPage.subItemLink('virtual-keys')).toBeVisible()

    await sidebarPage.groupButton('settings').click()
    await expect(sidebarPage.subItemLink('api-keys')).toHaveCount(0)
  })
})
