namespace ServiceRequests.Web.Data;

/// <summary>
/// Deletes old requests when the app starts and then once an hour, so that a
/// public demo does not keep what people typed into it. A failed run is logged
/// and tried again an hour later; it does not stop the app. Runs only if the
/// setting Demo:DeleteOldRequests is true.
/// </summary>
public sealed class ExpiredRequestCleaner(IServiceRequestStore store, ILogger<ExpiredRequestCleaner> logger)
    : BackgroundService
{
    public static readonly TimeSpan Retention = TimeSpan.FromDays(30);
    public static readonly TimeSpan Interval = TimeSpan.FromHours(1);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(Interval);
        do
        {
            try
            {
                var deleted = await store.DeleteOlderThanAsync(Retention, stoppingToken);
                if (deleted > 0)
                {
                    logger.LogInformation("Deleted {Count} requests older than {Days} days", deleted, Retention.Days);
                }
            }
            catch (Exception exception) when (exception is not OperationCanceledException)
            {
                logger.LogError(exception, "Deleting old requests failed");
            }
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }
}
