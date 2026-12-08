from django.urls import path

from . import views as v

urlpatterns = [
    path("state/", v.StateView.as_view()),
    path("transactions/", v.Transactions.as_view()),
    path("transactions/<str:pk>/", v.TransactionDetail.as_view()),
    path("transactions/<str:pk>/status/", v.TransactionStatus.as_view()),
    path("wallets/", v.Wallets.as_view()),
    path("wallets/<str:pk>/", v.WalletDetail.as_view()),
    path("transfers/", v.Transfers.as_view()),
    path("transfers/<str:pk>/status/", v.TransferStatus.as_view()),
    path("budgets/<str:month>/", v.BudgetDetail.as_view()),
    path("goals/", v.Goals.as_view()),
    path("goals/<str:pk>/moves/", v.GoalMoves.as_view()),
    path("goals/<str:pk>/archive/", v.GoalArchive.as_view()),
    path("debts/", v.Debts.as_view()),
    path("debts/<str:pk>/", v.DebtDetail.as_view()),
    path("debts/<str:pk>/payments/", v.DebtPayments.as_view()),
    path("debt-payments/<str:pk>/", v.DebtPaymentDetail.as_view()),
    path("categories/", v.Categories.as_view()),
    path("categories/<str:pk>/", v.CategoryDetail.as_view()),
    path("notifications/read/", v.NotificationsRead.as_view()),
    path("recurring/", v.Recurring.as_view()),
    path("recurring/<str:pk>/", v.RecurringDetail.as_view()),
]
