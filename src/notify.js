'use strict';

async function sendNotification(config, summary, logger) {
    const notification = config.options.notifications || {};
    if (!notification.webhookUrl) return false;
    if (notification.notifyOnErrorsOnly && summary.errors.length === 0) return false;

    const payload = {
        app: 'downloads-organizer',
        event: summary.errors.length > 0 ? 'error' : 'success',
        runId: summary.runId,
        reason: summary.reason,
        startedAt: summary.startedAt,
        endedAt: summary.endedAt,
        dateFolder: summary.dateFolder,
        moved: summary.movedFiles.length,
        renamed: summary.renamedFiles.length,
        duplicates: summary.duplicates.length,
        skipped: summary.skippedFiles.length,
        errors: summary.errors.length,
        errorDetails: summary.errors.slice(0, 10)
    };

    try {
        const response = await fetch(notification.webhookUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(10000)
        });

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }
        logger.verbose(`Notification sent to webhook.`);
        return true;
    } catch (err) {
        logger.warn(`Webhook notification failed: ${err.message}`);
        return false;
    }
}

module.exports = { sendNotification };
