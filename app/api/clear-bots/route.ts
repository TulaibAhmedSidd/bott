export const runtime = 'nodejs';

import { NextResponse } from 'next/server';
import connectDB from '@/app/mongodb';
import BotState from '@/app/models/BotState';
import { errorResponse } from '@/app/lib/validate';

/**
 * Stop all bots. Bots WITHOUT an open position are deleted. Bots that still hold coins are only
 * stopped (no new buys) and keep being managed, so no coins are ever orphaned.
 * Pass { closePositions: true } to also market-sell every open position.
 */
export async function POST(req: Request) {
    try {
        await connectDB();
        const body = await req.json().catch(() => ({}));

        await BotState.updateMany({}, { $set: { isRunning: false } });
        if (body.closePositions) {
            await BotState.updateMany({ status: 'HOLDING' }, { $set: { command: 'SELL_NOW' } });
        }

        const del = await BotState.deleteMany({ status: { $in: ['IDLE', 'STOPPED'] } });
        const kept = await BotState.countDocuments({});

        return NextResponse.json({
            success: true,
            deleted: del.deletedCount,
            keptWithOpenPositions: kept,
            message: kept
                ? `${kept} bot(s) still hold coins: they are stopped and will close at target/stop${body.closePositions ? ' (sell queued)' : ''}.`
                : 'All bots deleted.',
        });
    } catch (e) {
        return errorResponse(e);
    }
}
