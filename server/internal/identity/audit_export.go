package identity

import (
	"context"
	"database/sql"
)

// RecordFinanceAudit appends an audit event inside a caller-owned
// transaction (finance mutations record audit atomically with the
// mutation). Details must never contain credentials, amounts, notes,
// payee names or other sensitive payload content — entity IDs and
// scope labels only (SECURITY_AND_PRIVACY §8).
func (s *Service) RecordFinanceAudit(ctx context.Context, tx *sql.Tx, p *Principal, eventType string, details map[string]string) error {
	if p == nil {
		return ErrUnauthenticated
	}
	return s.store.insertAudit(ctx, tx, auditEvent{
		Type:          eventType,
		ActorUserID:   p.UserID,
		SubjectUserID: p.UserID,
		HouseholdID:   p.HouseholdID,
		MembershipID:  p.MembershipID,
		SessionID:     p.SessionID,
		Details:       details,
		CreatedAt:     s.now(),
	})
}
