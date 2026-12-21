import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import vm from 'node:vm';
import { ObjectId } from 'mongodb';

const memberEmail = 'contributor@example.test';
const ownerEmail = 'owner@example.test';
const organization = (slug, members = []) => ({ slug, name: `Organization ${slug}`, ownerEmail, ownerName: 'Owner', members, createdAt: new Date('2026-11-01') });
const workspace = (slug, organizationSlug, members = []) => ({ slug, name: `Workspace ${slug}`, organizationSlug, organizationName: `Organization ${organizationSlug}`, ownerEmail, ownerName: 'Owner', description: 'Bridge inspection', members, knowledgeSummary: { summary: 'SECRET KNOWLEDGE' }, createdAt: new Date('2026-11-01') });
const membership = (email, role = 'member', status = 'active') => ({ email, role, status });
function matches(doc, query) {
  return Object.entries(query).every(([key, value]) => {
    if (doc[key] instanceof ObjectId && value instanceof ObjectId) return String(doc[key]) === String(value);
    if (key === '$or') return value.some(condition => matches(doc, condition));
    if (key === 'members.email') return (doc.members || []).some(member => member.email === value);
    if (value && typeof value === 'object' && '$in' in value) return value.$in.includes(doc[key]);
    if (value && typeof value === 'object' && '$regex' in value) return value.$regex.test(doc[key]);
    return doc[key] === value;
  });
}
async function dataLibrary({ organizations = [], workspaces = [], gated = [] } = {}) {
  const stores = { organizations, workspaces, workspace_files: [], workspace_updates: [], workspace_tasks: [], auth_users: [] };
  const reads = [], mutations = [];
  const collection = name => ({
    find(query) {
      reads.push(name);
      const rows = (stores[name] || []).filter(doc => matches(doc, query));
      const cursor = { sort: () => cursor, limit: () => cursor, project: () => cursor, toArray: async () => rows };
      return cursor;
    },
    findOne: async query => { reads.push(name); return (stores[name] || []).find(doc => matches(doc, query)) || null; },
    updateOne: async (query, update) => {
      mutations.push({ name, query, update });
      const doc = (stores[name] || []).find(row => matches(row, query));
      if (doc && query['members.email']) {
        const member = doc.members.find(item => item.email === query['members.email']);
        for (const [key, value] of Object.entries(update.$set || {})) if (key.startsWith('members.$.')) member[key.slice(10)] = value;
      }
      return { modifiedCount: doc ? 1 : 0 };
    }
  });
  const mocks = {
    mongodb: { ObjectId },
    '@/lib/mongodb': { getDatabase: async () => ({ collection }) },
    '@/lib/rag': Object.fromEntries(['clearWorkspaceChunksForSource', 'ensureWorkspaceChunkCoverage', 'indexWorkspaceFile', 'indexWorkspaceUpdate', 'retrieveWorkspaceChunks'].map(key => [key, async () => []])),
    '@/lib/workspace-summary': { readStoredWorkspaceKnowledgeSummary: value => value || null, buildKnowledgeSummaryFallback: () => ({ summary: '' }) },
    '@/lib/billing': { assertOrganizationCanAddSeat: async () => {}, getCheckoutRequirementForUser: async ({ organization: org }) => ({ requiresCheckout: gated.includes(org?.slug), billingStatus: null }) }
  };
  const context = vm.createContext({ console, Date, ObjectId });
  const mod = new vm.SourceTextModule(await readFile(new URL('../lib/data.js', import.meta.url), 'utf8'), { context });
  await mod.link(specifier => {
    assert.ok(mocks[specifier], `Missing mock ${specifier}`);
    return new vm.SyntheticModule(Object.keys(mocks[specifier]), function () {
      for (const [key, value] of Object.entries(mocks[specifier])) this.setExport(key, value);
    }, { context });
  });
  await mod.evaluate();
  return { api: mod.namespace, reads, mutations, stores, getDatabase: async () => ({ collection }) };
}

test('capture context includes only active authorized paid destinations across organizations and no knowledge', async () => {
  const { api, reads } = await dataLibrary({
    organizations: [organization('one', [membership(memberEmail)]), organization('two', [membership(memberEmail)]), organization('invited', [membership(memberEmail, 'member', 'invited')]), organization('removed', [membership(memberEmail, 'admin', 'removed')]), organization('gated', [membership(memberEmail)])],
    workspaces: [workspace('first', 'one', [membership(memberEmail)]), workspace('second', 'two', [membership(memberEmail)]), workspace('invited-workspace', 'one', [membership(memberEmail, 'member', 'invited')]), workspace('unassigned', 'one'), workspace('not-paid', 'gated', [membership(memberEmail)])], gated: ['gated']
  });
  const context = await api.getCaptureContext(memberEmail);
  assert.deepEqual(Array.from(context.workspaces, item => item.slug), ['first', 'second']);
  assert.deepEqual(Array.from(context.organizations, item => item.slug), ['one', 'two']);
  assert.ok(context.workspaces.every(item => item.role === 'member' && item.canReadKnowledge === false));
  assert.doesNotMatch(JSON.stringify(context), /SECRET KNOWLEDGE|owner@example|members|knowledgeSummary/);
  assert.equal(reads.some(name => name === 'workspace_updates' || name === 'workspace_files'), false);
});

test('contributors can submit but cannot read workspace knowledge or private file downloads; billing revocation blocks submit', async () => {
  const orgs = [organization('one', [membership(memberEmail)])];
  const workspaces = [workspace('first', 'one', [membership(memberEmail)])];
  const { api, reads, stores } = await dataLibrary({ organizations: orgs, workspaces });
  assert.ok(await api.getAuthorizedWorkspace('first', memberEmail));
  assert.equal(await api.getAuthorizedKnowledgeWorkspace('first', memberEmail), null);
  assert.equal(await api.getWorkspaceDetailData('first', memberEmail), null);
  assert.equal(reads.includes('workspace_updates'), false);
  const fileId = new ObjectId();
  stores.workspace_files.push({ _id: fileId, workspaceSlug: 'first', fileName: 'Private drawing', knowledgeText: 'SECRET KNOWLEDGE' });
  assert.equal(await api.getAuthorizedWorkspaceFileById(String(fileId), memberEmail), null);
  const gated = await dataLibrary({ organizations: orgs, workspaces, gated: ['one'] });
  assert.equal(await gated.api.getAuthorizedWorkspace('first', memberEmail), null);
  assert.equal(await api.getAuthorizedWorkspace('first', 'stranger@example.test'), null);
});

test('admins can read assigned knowledge but cannot create workspaces, invite, remove or grant roles', async () => {
  const admin = 'admin@example.test';
  const { api } = await dataLibrary({ organizations: [organization('one', [membership(admin, 'admin')])], workspaces: [workspace('first', 'one', [membership(admin, 'admin')])] });
  assert.ok(await api.getAuthorizedKnowledgeWorkspace('first', admin));
  for (const call of [
    () => api.createWorkspace({ organizationSlug: 'one', ownerEmail: admin }),
    () => api.addOrganizationMember({ organizationSlug: 'one', requesterEmail: admin, memberEmail }),
    () => api.addWorkspaceMember({ workspaceSlug: 'first', requesterEmail: admin, memberEmail }),
    () => api.deleteWorkspace({ workspaceSlug: 'first', requesterEmail: admin }),
    () => api.updateOrganizationMemberRole({ organizationSlug: 'one', requesterEmail: admin, memberEmail, role: 'admin' }),
    () => api.updateWorkspaceMemberRole({ workspaceSlug: 'first', requesterEmail: admin, memberEmail, role: 'admin' })
  ]) await assert.rejects(call, /permission|Only organization owners/);
});

test('owner can promote and demote existing users; demotion removes inherited workspace admin access', async () => {
  const { api, stores } = await dataLibrary({ organizations: [organization('one', [membership(memberEmail)])], workspaces: [workspace('first', 'one', [membership(memberEmail)])] });
  await api.updateOrganizationMemberRole({ organizationSlug: 'one', requesterEmail: ownerEmail, memberEmail, role: 'admin' });
  assert.equal(stores.organizations[0].members[0].role, 'admin');
  assert.ok(await api.getAuthorizedKnowledgeWorkspace('first', memberEmail));
  await api.updateOrganizationMemberRole({ organizationSlug: 'one', requesterEmail: ownerEmail, memberEmail, role: 'member' });
  assert.equal(await api.getAuthorizedKnowledgeWorkspace('first', memberEmail), null);
  await api.updateWorkspaceMemberRole({ workspaceSlug: 'first', requesterEmail: ownerEmail, memberEmail, role: 'admin' });
  assert.ok(await api.getAuthorizedKnowledgeWorkspace('first', memberEmail));
  await api.updateWorkspaceMemberRole({ workspaceSlug: 'first', requesterEmail: ownerEmail, memberEmail, role: 'member' });
  assert.equal(await api.getAuthorizedKnowledgeWorkspace('first', memberEmail), null);
  await assert.rejects(() => api.updateOrganizationMemberRole({ organizationSlug: 'one', requesterEmail: ownerEmail, memberEmail: ownerEmail, role: 'member' }), /owner/);
});

test('organization admins require workspace assignment and former workspace owners cannot manage the organization', async () => {
  const admin = 'org-admin@example.test';
  const legacy = 'legacy-owner@example.test';
  const legacyWorkspace = { ...workspace('legacy', 'one'), ownerEmail: legacy };
  const { api } = await dataLibrary({ organizations: [organization('one', [membership(admin, 'admin'), membership(legacy)])], workspaces: [workspace('unassigned', 'one'), legacyWorkspace] });
  assert.equal(await api.getAuthorizedKnowledgeWorkspace('unassigned', admin), null);
  assert.equal((await api.getCaptureContext(admin)).workspaces.length, 0);
  assert.equal(await api.getAuthorizedOwnerWorkspace('legacy', legacy), null);
  await assert.rejects(() => api.addWorkspaceMember({ workspaceSlug: 'legacy', requesterEmail: legacy, memberEmail: admin }), /Only organization owners/);
  assert.ok(await api.getAuthorizedOwnerWorkspace('unassigned', ownerEmail));
});

test('an expired organization stays available to its owner for renewal but never for capture or admin settings', async () => {
  const admin = 'admin@example.test';
  const { api } = await dataLibrary({ organizations: [organization('expired', [membership(admin, 'admin')])], workspaces: [workspace('locked', 'expired', [membership(admin, 'admin')])], gated: ['expired'] });
  assert.equal((await api.getOwnedOrganizationSettings('expired', ownerEmail)).slug, 'expired');
  assert.equal(await api.getOwnedOrganizationSettings('expired', admin), null);
  assert.equal(await api.getAuthorizedOwnerWorkspace('locked', ownerEmail), null);
  assert.equal((await api.getCaptureContext(ownerEmail)).workspaces.length, 0);
});

test('legacy tasks, reports, exports, schedules and chat endpoints deny admins before content or AI work', async () => {
  const forbidden = () => { throw new Error('Privileged work must not execute for an admin'); };
  const adminData = { workspace: { slug: 'sample' }, permissions: { canManageWorkspaceMembers: false, canReadKnowledge: true } };
  const mockData = {
    getAuthorizedOwnerWorkspace: async () => null, getWorkspaceDetailData: async () => adminData,
    createWorkspaceTask: forbidden, updateWorkspaceTask: forbidden, getWorkspaceChatHistory: forbidden,
    getWorkspaceChatContext: forbidden, saveWorkspaceChatMessage: forbidden, getWorkspaceProgressReportContext: forbidden
  };
  const mocks = {
    'next/server': { NextResponse: { json: (body, options = {}) => ({ body, status: options.status || 200 }) } },
    '@/auth': { auth: handler => handler || { user: { email: memberEmail } } },
    '@/lib/data': mockData, mongodb: { ObjectId },
    '@/lib/mongodb': { getDatabase: async () => ({ collection: () => ({ findOne: async () => ({ workspaceSlug: 'sample' }) }) }) },
    '@/lib/user-display-name': { getDisplayNameFromEmail: () => 'Admin' },
    '@/lib/ai-models': { textModelOptions: () => ({ model: 'test' }) },
    '@/lib/openai': { openai: { responses: { create: forbidden } } },
    '@/lib/report-html': { buildWorkspaceProgressReportHtml: forbidden },
    '@/lib/workspace-reports': { saveReportVersion: forbidden, listWorkspaceReports: forbidden, canReadSavedReport: forbidden, reportSections: forbidden },
    '@/lib/evidence-utils': { normalizeReportPeriod: () => ({}), normalizeDateOnly: value => value, advanceReportDate: forbidden },
    '@/lib/report-templates': { getReportTemplateDefinition: () => ({ id: 'default-progress' }) },
    '@/lib/report-citations': { hasUnknownCitations: forbidden },
    '@/lib/report-generation': { generateWorkspaceReport: forbidden },
    '@/lib/automation-reports': { configureReportSchedule: forbidden },
    pdfkit: { default: class {} }, docx: { Document: class {}, Packer: {}, Paragraph: class {}, TextRun: class {}, HeadingLevel: {} }
  };
  const cases = [
    ['app/api/workspace-tasks/route.js', ['POST']], ['app/api/workspace-tasks/[id]/route.js', ['PATCH']],
    ['app/api/ai/workspace-chat/route.js', ['GET', 'POST']], ['app/api/ai/workspace-report/route.js', ['POST']],
    ['app/api/workspace-reports/route.js', ['GET', 'POST']], ['app/api/workspace-reports/[id]/export/route.js', ['GET']],
    ['app/api/workspace-report-schedule/route.js', ['GET', 'POST']]
  ];
  for (const [path, methods] of cases) {
    const context = vm.createContext({ console, Date, ObjectId, URL, Response });
    const mod = new vm.SourceTextModule(await readFile(new URL(`../${path}`, import.meta.url), 'utf8'), { context });
    await mod.link(specifier => {
      assert.ok(mocks[specifier], `Missing mock ${specifier}`);
      return new vm.SyntheticModule(Object.keys(mocks[specifier]), function () { for (const [key, value] of Object.entries(mocks[specifier])) this.setExport(key, value); }, { context });
    });
    await mod.evaluate();
    for (const method of methods) {
      const req = { auth: { user: { email: memberEmail } }, url: 'https://collato.test/api?workspaceSlug=sample&format=pdf', json: async () => ({ workspaceSlug: 'sample', title: 'Test', question: 'Test', id: new ObjectId().toString(), cadence: 'monthly', nextReportDate: '2026-11-30' }) };
      const result = await mod.namespace[method](req, { params: { id: new ObjectId().toString() } });
      assert.equal(result.status, 403, `${path} ${method}`);
    }
  }
});


test('stored capture image references survive the real authorized file mapper and download service', async () => {
  const { api, stores, getDatabase } = await dataLibrary({ organizations: [organization('one', [membership(memberEmail)])], workspaces: [workspace('first', 'one', [membership(memberEmail)])] });
  const fileId = new ObjectId();
  const captureId = 'b'.repeat(64);
  const imageBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  stores.workspace_files.push({ _id: fileId, workspaceSlug: 'first', fileName: 'Site photo.png', fileType: 'image/png', storageProvider: 'capture', uploadedBy: memberEmail, captureId, captureImageIndex: 0 });
  stores.update_captures = [{ _id: captureId, workspaceSlug: 'first', committedWorkspaceSlug: 'first', createdBy: memberEmail, status: 'saved', images: [{ type: 'image/png', bytes: imageBytes }] }];
  const mapped = await api.getAuthorizedWorkspaceFileById(String(fileId), ownerEmail);
  assert.equal(mapped.captureId, captureId);
  assert.equal(mapped.captureImageIndex, 0);
  assert.equal(mapped.storageProvider, 'capture');
  class TestResponse extends Response { static json(body, options = {}) { return new TestResponse(JSON.stringify(body), { status: options.status || 200 }); } }
  const mocks = {
    'next/server': { NextResponse: TestResponse }, '@/auth': { auth: handler => handler },
    '@/lib/data': { getAuthorizedWorkspaceFileById: api.getAuthorizedWorkspaceFileById },
    '@/lib/mongodb': { getDatabase }, '@vercel/blob': { get: () => { throw new Error('Capture images should resolve from the saved source'); } }
  };
  const context = vm.createContext({ console, Date, Buffer, Response, URL });
  const mod = new vm.SourceTextModule(await readFile(new URL('../app/api/workspace-files/[id]/download/route.js', import.meta.url), 'utf8'), { context });
  await mod.link(specifier => new vm.SyntheticModule(Object.keys(mocks[specifier]), function () { for (const [key, value] of Object.entries(mocks[specifier])) this.setExport(key, value); }, { context }));
  await mod.evaluate();
  const req = email => ({ auth: { user: { email } }, nextUrl: new URL('https://collato.test/api/download?download=1') });
  const path = { params: { id: String(fileId) } };
  const downloaded = await mod.namespace.GET(req(ownerEmail), path);
  assert.equal(downloaded.status, 200);
  assert.equal(downloaded.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), imageBytes);
  assert.equal((await mod.namespace.GET(req(memberEmail), path)).status, 404);
  stores.update_captures[0].committedWorkspaceSlug = 'another-workspace';
  assert.equal((await mod.namespace.GET(req(ownerEmail), path)).status, 404);
});
