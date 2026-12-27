using Npgsql;
using ServiceRequests.Web.Requests;

namespace ServiceRequests.Web.Data;

public sealed class PostgresServiceRequestStore(NpgsqlDataSource dataSource) : IServiceRequestStore
{
    // Values are sent as parameters, never concatenated into the SQL text.
    // id and created_at are filled in by the database defaults.
    //
    // A key that is already in the table belongs to a request that arrived before, so
    // nothing is inserted. The update writes back the same key, only because PostgreSQL
    // wouldn't return the row otherwise. WHERE skips a row with other content, and then
    // nothing is returned. If the first request is still being saved, this one waits.
    private const string SaveSql = """
        INSERT INTO service_requests AS saved (idempotency_key, name, email, service, description)
        VALUES (@key, @name, @email, @service, @description)
        ON CONFLICT (idempotency_key) DO UPDATE SET idempotency_key = EXCLUDED.idempotency_key
        WHERE (saved.name, saved.email, saved.service, saved.description)
            = (EXCLUDED.name, EXCLUDED.email, EXCLUDED.service, EXCLUDED.description)
        RETURNING id, created_at
        """;

    private const string DeleteSql = "DELETE FROM service_requests WHERE created_at < now() - @age";

    public async Task<StoredRequest?> SaveAsync(Guid key, ServiceRequestInput request, CancellationToken cancellationToken)
    {
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);

        await using var command = new NpgsqlCommand(SaveSql, connection, transaction);
        command.Parameters.AddWithValue("key", key);
        command.Parameters.AddWithValue("name", request.Name);
        command.Parameters.AddWithValue("email", request.Email);
        command.Parameters.AddWithValue("service", request.Service);
        command.Parameters.AddWithValue("description", request.Description);

        StoredRequest? stored = null;
        await using (var reader = await command.ExecuteReaderAsync(cancellationToken))
        {
            if (await reader.ReadAsync(cancellationToken))
            {
                stored = new StoredRequest(reader.GetGuid(0), reader.GetFieldValue<DateTimeOffset>(1));
            }
        }

        // The id leaves this method only after COMMIT succeeds.
        await transaction.CommitAsync(cancellationToken);
        return stored;
    }

    public async Task<int> DeleteOlderThanAsync(TimeSpan age, CancellationToken cancellationToken)
    {
        await using var command = dataSource.CreateCommand(DeleteSql);
        command.Parameters.AddWithValue("age", age);
        return await command.ExecuteNonQueryAsync(cancellationToken);
    }
}
