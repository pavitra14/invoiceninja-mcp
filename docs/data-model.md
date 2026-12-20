# Data model

Invoice Ninja already has clients, projects, tasks, quotes, invoices and payments. The workflow tools add a light convention on top, so a freelancer or small agency can track work end to end. You don't have to use it: the generic tools work with plain Invoice Ninja data.

```
Client ──< Project ──< Iteration (Invoice Ninja task)
              │             │
              ├──< Quote ───┘  (a quote prices an iteration)
              └──< Invoice ──< Payment
```

| Concept                | Stored as                                                                                                                                                | Extra fields (defaults)                                                                                       |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Client                 | Client, with contacts                                                                                                                                    |                                                                                                               |
| Project                | Project (`client_id`, `budgeted_hours`, `task_rate`, `due_date`)                                                                                         | **Status** in `custom_value1`, **Deployed** in `custom_value2` (`1`/`0`), **Deployed URL** in `custom_value3` |
| Iteration              | Task under the project. The task status is the iteration's state (Backlog, Ready to do, In progress, Done or your own) and its time log holds the hours. | **Deployed** in `custom_value1`, **Deployed URL** in `custom_value2`                                          |
| Quote for an iteration | Quote with `project_id`                                                                                                                                  | **Iteration** (the task id) in `custom_value1`                                                                |
| Invoice                | Invoice with `project_id`, often converted from a quote                                                                                                  | **Iteration** in `custom_value1`                                                                              |
| Paid or not            | Invoice status (`paid` when status is 4) and `balance`                                                                                                   |                                                                                                               |

Every custom-field slot can be remapped with the `FIELD_*` variables in [configuration](configuration.md).

## Making the fields visible in Invoice Ninja

Invoice Ninja only shows a custom field in its web app once the field has a label. Run the `setup_custom_fields` tool once (ask your assistant to). It labels:

- Project: `Status` (a dropdown with `PROJECT_STATUSES`), `Deployed` (switch), `Deployed URL`
- Task: `Deployed` (switch), `Deployed URL`
- Quote and invoice: `Iteration`

It keeps any labels you already have on other slots, and it's safe to run again.

## Typical flow

1. `create_client`
2. `create_project` with `status: "Quoted"`
3. `create_iteration` for each round of work
4. `create_quote` with `iteration_id`, then `approve_quote` when the client agrees
5. `log_time` as you work, or `bulk_action` on tasks with `start` and `stop`
6. `convert_quote_to_invoice`, then `send_email` (only when you want the client emailed) or `mark_invoice_sent`
7. `record_payment` when the money arrives
8. `update_iteration` / `update_project` with `deployed: true` and the URL
9. `project_summary` or `dashboard` at any time
