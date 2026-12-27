import { MongoClient } from "mongodb";
const uri = process.env.MONGODB_URI;
if (!uri) {
    throw new Error("MONGODB_URI is not set.");
}
// Only the trial preview opts in. A configuration mistake must never route
// test sign-ins, OAuth grants, or worker activity to the primary database.
function databaseName(env) {
    if (!env.COLLATO_MCP_TRIAL) return "collato";
    if (env.COLLATO_MCP_TRIAL !== "1" || env.VERCEL_ENV !== "preview") {
        throw new Error("COLLATO_MCP_TRIAL=1 is only valid on a preview deployment.");
    }
    return "collato_mcp_trial";
}
const database = databaseName(process.env);
const globalForMongo = global;
function createMongoClient() {
    return new MongoClient(uri, {
        serverSelectionTimeoutMS: 10000,
        connectTimeoutMS: 10000
    });
}
async function getMongoClient() {
    if (!globalForMongo._mongoClientPromise) {
        const client = createMongoClient();
        globalForMongo._mongoClientPromise = client.connect().catch((error) => {
            globalForMongo._mongoClientPromise = null;
            throw error;
        });
    }
    return globalForMongo._mongoClientPromise;
}
export const mongoClientPromise = getMongoClient();
export async function getDatabase() {
    const connectedClient = await getMongoClient();
    return connectedClient.db(database);
}

