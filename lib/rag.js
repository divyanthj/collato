import { getDatabase } from "@/lib/mongodb";
import { openai } from "@/lib/openai";
import { AI_CONFIG } from "@/lib/ai-models";
const EMBEDDING_MODEL = AI_CONFIG.embedding;
const MAX_CHUNK_LENGTH = 900;
const CHUNK_OVERLAP = 120;
function normalizeWhitespace(value) {
    return value.replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}
function splitLargeBlock(block, maxLength) {
    const text = normalizeWhitespace(block);
    if (!text) {
        return [];
    }
    if (text.length <= maxLength) {
        return [text];
    }
    const segments = [];
    let start = 0;
    while (start < text.length) {
        const end = Math.min(start + maxLength, text.length);
        segments.push(text.slice(start, end).trim());
        if (end >= text.length) {
            break;
        }
        start = Math.max(end - CHUNK_OVERLAP, start + 1);
    }
    return segments.filter(Boolean);
}
function chunkText(input) {
    const text = normalizeWhitespace(input);
    if (!text) {
        return [];
    }
    const blocks = text.split(/\n\s*\n/).flatMap((block) => splitLargeBlock(block, MAX_CHUNK_LENGTH));
    const chunks = [];
    let current = "";
    for (const block of blocks) {
        if (!current) {
            current = block;
            continue;
        }
        if (`${current}\n\n${block}`.length <= MAX_CHUNK_LENGTH) {
            current = `${current}\n\n${block}`;
            continue;
        }
        chunks.push(current);
        current = block;
    }
    if (current) {
        chunks.push(current);
    }
    return chunks;
}
function cosineSimilarity(a, b) {
    if (a.length === 0 || b.length === 0 || a.length !== b.length) {
        return 0;
    }
    let dotProduct = 0;
    let aMagnitude = 0;
    let bMagnitude = 0;
    for (let index = 0; index < a.length; index += 1) {
        dotProduct += a[index] * b[index];
        aMagnitude += a[index] * a[index];
        bMagnitude += b[index] * b[index];
    }
    if (!aMagnitude || !bMagnitude) {
        return 0;
    }
    return dotProduct / (Math.sqrt(aMagnitude) * Math.sqrt(bMagnitude));
}
async function createEmbeddings(texts) {
    if (texts.length === 0) {
        return [];
    }
    const response = await openai.embeddings.create({
        model: EMBEDDING_MODEL,
        input: texts
    });
    return response.data.map((item) => item.embedding);
}
function buildFileChunkInputs(file) {
    const sourceLabel = `File: ${file.fileName}`;
    return chunkText(`${file.reviewState === "needs_review" ? "Unreviewed AI extraction; verify against the original source: " : ""}${file.knowledgeText}`).map((text, index) => ({
        workspaceSlug: file.workspaceSlug,
        sourceType: "file",
        sourceId: file.id,
        chunkIndex: index,
        sourceLabel,
        title: file.fileName,
        text,
        createdAt: new Date(file.createdAt)
    }));
}
function buildUpdateText(update) {
    if (update.reviewState === "needs_review") return `Original evidence (AI interpretation awaiting review): ${update.body}`;
    const sections = [
        `Channel: ${update.channel}`,
        `Submitted by: ${update.createdByName}`,
        `Summary: ${update.structured.summary}`,
        update.structured.keyPoints.length ? `Key points: ${update.structured.keyPoints.join("; ")}` : "",
        update.structured.actionItems.length ? `Action items: ${update.structured.actionItems.join("; ")}` : "",
        `Knowledge contribution: ${update.structured.knowledgeContribution}`,
        `Raw update: ${update.body}`
    ];
    return sections.filter(Boolean).join("\n");
}
function buildUpdateChunkInputs(update) {
    const sourceLabel = `Update: ${update.createdByName} | ${new Date(update.createdAt).toLocaleDateString()}`;
    return chunkText(buildUpdateText(update)).map((text, index) => ({
        workspaceSlug: update.workspaceSlug,
        sourceType: "update",
        sourceId: update.id,
        ...(update.mcpRevision ? { mcpRevision: update.mcpRevision } : {}),
        chunkIndex: index,
        sourceLabel,
        title: `${update.channel} update`,
        text,
        createdAt: new Date(update.createdAt)
    }));
}
async function replaceChunks(sourceType, sourceId, chunks) {
    const db = await getDatabase();
    const collection = db.collection("workspace_knowledge_chunks");
    await collection.deleteMany({ sourceType, sourceId });
    if (chunks.length === 0) {
        return;
    }
    const embeddings = await createEmbeddings(chunks.map((chunk) => chunk.text));
    const documents = chunks.map((chunk, index) => ({
        ...chunk,
        embedding: embeddings[index]
    }));
    await collection.insertMany(documents);
}
export async function indexWorkspaceFile(file) {
    if (file.aiPrivate) {
        await clearWorkspaceChunksForSource({
            sourceType: "file",
            sourceId: file.id
        });
        return;
    }
    await replaceChunks("file", file.id, buildFileChunkInputs(file));
}
export async function indexWorkspaceUpdate(update) {
    if (update.aiPrivate) {
        await clearWorkspaceChunksForSource({
            sourceType: "update",
            sourceId: update.id
        });
        return;
    }
    await replaceChunks("update", update.id, buildUpdateChunkInputs(update));
}
export async function ensureWorkspaceChunkCoverage(input) {
    const db = await getDatabase();
    const collection = db.collection("workspace_knowledge_chunks");
    const existing = await collection
        .find({ workspaceSlug: input.workspaceSlug }, { projection: { _id: 0, sourceType: 1, sourceId: 1, mcpRevision: 1 } })
        .toArray();
    const sourceKeys = new Set(existing.map((item) => `${String(item.sourceType)}:${String(item.sourceId)}`));
    // Embeddings can finish out of order if a chat corrects an update during
    // indexing. Regenerate stale versions even though the source ID is stable.
    const currentRevisions = new Map(input.updates.filter(item => item.mcpRevision).map(item => [item.id, item.mcpRevision]));
    const stale = new Set(existing.filter(item => item.sourceType === "update" && currentRevisions.has(item.sourceId)
        && item.mcpRevision !== currentRevisions.get(item.sourceId)).map(item => item.sourceId));
    for (const file of input.files) {
        if (file.aiPrivate) {
            if (sourceKeys.has(`file:${file.id}`)) {
                await clearWorkspaceChunksForSource({
                    sourceType: "file",
                    sourceId: file.id
                });
            }
            continue;
        }
        if (!sourceKeys.has(`file:${file.id}`)) {
            await indexWorkspaceFile(file);
        }
    }
    for (const update of input.updates) {
        if (update.aiPrivate) {
            if (sourceKeys.has(`update:${update.id}`)) {
                await clearWorkspaceChunksForSource({
                    sourceType: "update",
                    sourceId: update.id
                });
            }
            continue;
        }
        if (stale.has(update.id) || !sourceKeys.has(`update:${update.id}`)) {
            await indexWorkspaceUpdate(update);
        }
    }
}
export async function retrieveWorkspaceChunks(input) {
    const db = await getDatabase();
    const collection = db.collection("workspace_knowledge_chunks");
    const questionText = normalizeWhitespace(input.question);
    if (!questionText) {
        return [];
    }
    const questionEmbedding = (await createEmbeddings([questionText]))[0];
    if (!questionEmbedding) {
        return [];
    }
    const storedChunks = await collection
        .find({ workspaceSlug: input.workspaceSlug }, {
        projection: {
            _id: 0,
            sourceType: 1,
            sourceId: 1,
            sourceLabel: 1,
            title: 1,
            text: 1,
            embedding: 1,
            createdAt: 1
        }
    })
        .toArray();
    const ranked = storedChunks
        .filter(chunk => !input.allowedSourceKeys || input.allowedSourceKeys.includes(`${chunk.sourceType}:${chunk.sourceId}`))
        .map((chunk) => ({
        sourceType: (chunk.sourceType === "update" ? "update" : "file"),
        sourceId: String(chunk.sourceId),
        sourceLabel: String(chunk.sourceLabel),
        title: String(chunk.title),
        text: String(chunk.text),
        similarity: cosineSimilarity(Array.isArray(chunk.embedding) ? chunk.embedding.map((value) => Number(value)) : [], questionEmbedding),
        createdAt: chunk.createdAt instanceof Date
            ? chunk.createdAt.getTime()
            : new Date(String(chunk.createdAt ?? new Date(0))).getTime()
    }))
        .sort((left, right) => {
        if (right.similarity !== left.similarity) {
            return right.similarity - left.similarity;
        }
        return right.createdAt - left.createdAt;
    });
    const limit = input.limit ?? 6;
    const uniqueSourceIds = new Set();
    const results = [];
    for (const chunk of ranked) {
        const sourceKey = `${chunk.sourceType}:${chunk.sourceId}`;
        if (uniqueSourceIds.has(sourceKey) && results.length >= limit) {
            continue;
        }
        results.push({
            sourceType: chunk.sourceType,
            sourceId: chunk.sourceId,
            sourceLabel: chunk.sourceLabel,
            title: chunk.title,
            text: chunk.text,
            similarity: chunk.similarity
        });
        uniqueSourceIds.add(sourceKey);
        if (results.length >= limit) {
            break;
        }
    }
    return results;
}
export async function clearWorkspaceChunksForSource(input) {
    const db = await getDatabase();
    const collection = db.collection("workspace_knowledge_chunks");
    await collection.deleteMany({
        sourceType: input.sourceType,
        sourceId: input.sourceId
    });
}
