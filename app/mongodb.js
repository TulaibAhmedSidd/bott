import mongoose from "mongoose";

let cached = global.mongoose;

if (!cached) {
  cached = global.mongoose = { conn: null, promise: null };
}

function getMongoUri() {
  // Plain MONGO_URI preferred; NEXT_PUBLIC_ name kept for old deployments.
  return process.env.MONGO_URI || process.env.MONGODB_URI || process.env.NEXT_PUBLIC_MONGO_URI;
}

async function connectDB() {
  if (cached.conn) {
    return cached.conn;
  }

  const uri = getMongoUri();
  if (!uri) {
    throw new Error('MONGO_URI is not set. Put it in .env.local');
  }

  if (!cached.promise) {
    mongoose.set("strictPopulate", false);
    cached.promise = mongoose.connect(uri).then((m) => m).catch((err) => {
      cached.promise = null;
      throw err;
    });
  }

  cached.conn = await cached.promise;
  return cached.conn;
}

export default connectDB;
