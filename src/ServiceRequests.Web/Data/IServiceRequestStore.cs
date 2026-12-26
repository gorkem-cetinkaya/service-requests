using ServiceRequests.Web.Requests;

namespace ServiceRequests.Web.Data;

/// <summary>What the database filled in for a saved request.</summary>
public sealed record StoredRequest(Guid Id, DateTimeOffset CreatedAt);

public interface IServiceRequestStore
{
    /// <summary>
    /// Saves a validated request and returns the id and time set by the database.
    /// Returns only after the insert is committed; any failure throws.
    /// </summary>
    Task<StoredRequest> InsertAsync(ServiceRequestInput request, CancellationToken cancellationToken);

    /// <summary>Deletes requests created longer ago than <paramref name="age"/> and returns how many.</summary>
    Task<int> DeleteOlderThanAsync(TimeSpan age, CancellationToken cancellationToken);
}
