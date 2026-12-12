package finance

import (
	"context"
	"net/http"
	"strings"
	"testing"
)

// M8 audit review: finance mutations append payload-free audit rows
// (actor + entityId + scope only) atomically, and no endpoint exposes
// audit history to household members.

func TestFinanceAuditContainsNoPayloadsAndNoBrowseRoute(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	shared := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Joint", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 10000})
	priv := mustAccount(t, w, w.alice, CreateAccountInput{Name: "AliceTopSecretAccount", Type: AccountSavings, Visibility: VisibilityPrivate})

	grp, err := w.svc.CreateCategoryGroup(ctx, w.alice, CreateGroupInput{Name: "SecretGroupName"})
	if err != nil {
		t.Fatal(err)
	}
	grpName := "RenamedSecretGroup"
	if _, err := w.svc.UpdateCategoryGroup(ctx, w.alice, grp.ID, UpdateGroupInput{Name: &grpName, ExpectedRevision: 1}); err != nil {
		t.Fatal(err)
	}
	cat, err := w.svc.CreateCategory(ctx, w.alice, CreateCategoryInput{Name: "SecretCategoryName", Kind: KindExpense})
	if err != nil {
		t.Fatal(err)
	}
	catName := "RenamedSecretCategory"
	if _, err := w.svc.UpdateCategory(ctx, w.alice, cat.ID, UpdateCategoryInput{Name: &catName, ExpectedRevision: 1}); err != nil {
		t.Fatal(err)
	}
	payee, err := w.svc.CreatePayee(ctx, w.alice, CreatePayeeInput{Name: "SecretPayeeName", Scope: VisibilityPrivate})
	if err != nil {
		t.Fatal(err)
	}
	payeeName := "RenamedSecretPayee"
	if _, err := w.svc.UpdatePayee(ctx, w.alice, payee.ID, UpdatePayeeInput{Name: &payeeName, ExpectedRevision: 1}); err != nil {
		t.Fatal(err)
	}
	tx := mustTxn(t, w, w.alice, CreateTransactionInput{
		AccountID: priv.ID, Type: TxnExpense, AmountMinor: -777001,
		TransactionDate: "2026-08-01", Description: "SECRET_TRANSACTION_DESCRIPTION",
		PayeeID: payee.ID, CategoryID: cat.ID,
	})
	_ = tx
	sp, _, err := w.svc.CreateTransfer(ctx, w.alice, CreateTransferInput{
		FromAccountID: shared.ID, ToAccountID: priv.ID, AmountMinor: 424242,
		TransactionDate: "2026-08-02", Description: "SECRET_TRANSFER_DESCRIPTION", IdempotencyKey: "audit-sp",
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := w.svc.VoidTransaction(ctx, w.alice, sp.FromTransaction.ID, sp.FromTransaction.Revision, "audit-void"); err != nil {
		t.Fatal(err)
	}

	rows, err := w.db.QueryContext(ctx, `SELECT event_type, COALESCE(actor_user_id,''), details FROM audit_events`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var allDetails strings.Builder
	seen := map[string]bool{}
	for rows.Next() {
		var evType, actor, details string
		if err := rows.Scan(&evType, &actor, &details); err != nil {
			t.Fatal(err)
		}
		allDetails.WriteString(details)
		allDetails.WriteString("\n")
		if strings.HasPrefix(evType, "finance_") {
			seen[evType] = true
			if actor != w.alice.UserID {
				t.Fatalf("finance audit %s actor = %q, want alice (all mutations here are alice's)", evType, actor)
			}
		}
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	// Entity IDs of the actor's own records are the audit trail's
	// purpose (server-side only, no browse route below); payload
	// content — names, descriptions, amounts, and the hidden
	// counterpart leg ID — must never appear.
	for _, leaked := range []string{
		"AliceTopSecretAccount", "SecretPayeeName", "RenamedSecretPayee",
		"SECRET_TRANSACTION_DESCRIPTION", "SECRET_TRANSFER_DESCRIPTION",
		"SecretCategoryName", "SecretGroupName", "777001", "424242",
		sp.ToTransaction.ID,
	} {
		if strings.Contains(allDetails.String(), leaked) {
			t.Fatalf("audit details leaked %q:\n%s", leaked, allDetails.String())
		}
	}
	for _, want := range []string{
		EventAccountCreated, EventTransactionCreated, EventTransferCreated, EventTransferVoided,
		EventGroupCreated, EventGroupUpdated, EventCategoryCreated, EventCategoryUpdated,
		EventPayeeCreated, EventPayeeUpdated,
	} {
		if !seen[want] {
			t.Fatalf("expected audit event %s, seen %v", want, seen)
		}
	}

	// No audit-browsing route exists for any principal.
	aliceCookie, _ := loginCookies(t, w.handler, aliceLogin, alicePW)
	for _, path := range []string{"/api/v1/finance/audit", "/api/v1/audit", "/api/v1/household/audit"} {
		rec := httpDo(t, w.handler, "GET", path, "", aliceCookie, "", "")
		if rec.Code != http.StatusNotFound {
			t.Fatalf("audit browse %s: %d %s", path, rec.Code, rec.Body)
		}
	}
}
