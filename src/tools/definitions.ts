import { annotateTools } from './annotations.js';
import { Tool } from '@modelcontextprotocol/sdk/types.js';
import { guideTools } from './guides.js';
import { diagnosticTools } from './diagnostics.js';
import { aggregateTools } from './aggregates.js';

const accountIdProperty = {
  account_id: {
    type: 'number',
    description:
      'Chatwoot account ID. If omitted, uses CHATWOOT_ACCOUNT_ID; required when that env var is not set (multi-account mode). Call get_profile to list the accounts this token can access.',
  },
};

const listViewProperties = {
  verbose: {
    type: 'boolean',
    description: 'Defaults to MCP_DEFAULT_VERBOSE=true, otherwise false (compact summary). Set true for the full Chatwoot object (credentials are always removed).',
  },
  limit: {
    type: 'number', minimum: 1, maximum: 100,
    description: 'Cuts only returned items of the current page (1-100); no network saving. Meta counts remain the full totals. Do not use limit when paging through everything.',
  },
};

const CONVERSATION_FILTER_KEYS =
  'Standard keys: status, assignee_id, inbox_id, team_id, priority, display_id, campaign_id, labels, browser_language, conversation_language, country_code, referer, created_at, last_activity_at. Custom attribute keys are also accepted.';
const CONTACT_FILTER_KEYS =
  'Standard keys: name, email, phone_number, identifier, country_code, city, company, created_at, last_activity_at, blocked, labels, referer. Custom attribute keys are also accepted.';

function filterItemSchema(keysDescription: string) {
  return {
    type: 'object',
    properties: {
      attribute_key: { type: 'string', description: keysDescription },
      filter_operator: {
        type: 'string',
        enum: ['equal_to', 'not_equal_to', 'contains', 'does_not_contain', 'is_present', 'is_not_present', 'is_greater_than', 'is_less_than', 'days_before', 'starts_with'],
      },
      values: { type: 'array', items: {} },
      query_operator: { type: 'string', enum: ['AND', 'OR'], description: 'Join to the next filter; omit on the last filter.' },
    },
    required: ['attribute_key', 'filter_operator', 'values'],
  };
}

const SORT_BY_VALUES = [
  'last_activity_at_asc',
  'last_activity_at_desc',
  'last_message_at_asc',
  'last_message_at_desc',
  'created_at_asc',
  'created_at_desc',
  'priority_asc',
  'priority_desc',
  'waiting_since_asc',
  'waiting_since_desc',
  'priority_desc_created_at_asc',
  'unread',
];

const COMPANY_SORT_DESC =
  'Sort field: name, domain, created_at, last_activity_at or contacts_count. Prefix with "-" for descending (e.g. "-created_at").';

export const tools: Tool[] = annotateTools([
  // ─── Health ──────────────────────────────────────────────
  {
    name: 'chatwoot_health',
    description:
      'Test connection to the Chatwoot instance and return account information. Use this to verify the MCP server is properly configured.',
    inputSchema: {
      type: 'object' as const,
      properties: { ...accountIdProperty },
    },
  },

  // ─── Contacts ────────────────────────────────────────────
  {
    name: 'list_contacts',
    description:
      'List contacts in the Chatwoot account with pagination. Returns contact name, email, phone, and metadata.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        ...listViewProperties,
        page: { type: 'number', description: 'Page number (default: 1)' },
        sort: {
          type: 'string',
          description: 'Sort field',
          enum: ['name', 'email', 'phone_number', 'last_activity_at', 'created_at'],
        },
        ...accountIdProperty,
      },
    },
  },
  {
    name: 'get_contact',
    description: 'Get detailed information about a specific contact by their ID.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        contact_id: { type: 'number', description: 'The contact ID' },
        ...accountIdProperty,
      },
      required: ['contact_id'],
    },
  },
  {
    name: 'create_contact',
    description:
      'Create a new contact in Chatwoot. At least one of name, email, or phone_number is recommended.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        name: { type: 'string', description: 'Contact name' },
        email: { type: 'string', description: 'Contact email address' },
        phone_number: {
          type: 'string',
          description: 'Phone number with country code (e.g., +5212345678)',
        },
        identifier: { type: 'string', description: 'Custom unique identifier' },
        inbox_id: { type: 'number', description: 'Inbox to associate the contact with' },
        custom_attributes: {
          type: 'object',
          description: 'Custom attributes as key-value pairs',
        },
        ...accountIdProperty,
      },
    },
  },
  {
    name: 'update_contact',
    description: 'Update an existing contact. Only provided fields will be updated.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        contact_id: { type: 'number', description: 'The contact ID to update' },
        name: { type: 'string', description: 'New name' },
        email: { type: 'string', description: 'New email' },
        phone_number: { type: 'string', description: 'New phone number' },
        custom_attributes: { type: 'object', description: 'Custom attributes to set' },
        ...accountIdProperty,
      },
      required: ['contact_id'],
    },
  },
  {
    name: 'search_contacts',
    description:
      'Search contacts by name, email, phone number, or identifier. Returns matching contacts.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        ...listViewProperties,
        query: { type: 'string', description: 'Search query (name, email, phone, or identifier)' },
        page: { type: 'number', description: 'Page number (default: 1)' },
        ...accountIdProperty,
      },
      required: ['query'],
    },
  },
  {
    name: 'get_contact_conversations',
    description: 'Get all conversations associated with a specific contact.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        ...listViewProperties,
        contact_id: { type: 'number', description: 'The contact ID' },
        ...accountIdProperty,
      },
      required: ['contact_id'],
    },
  },

  // ─── Conversations ──────────────────────────────────────
  {
    name: 'list_conversations',
    description:
      'List conversations with optional filters for status, assignee, inbox, team, and labels.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        ...listViewProperties,
        status: {
          type: 'string',
          description: 'Filter by status',
          enum: ['open', 'resolved', 'pending', 'snoozed', 'all'],
        },
        assignee_type: {
          type: 'string',
          description: 'Filter by assignee type',
          enum: ['me', 'unassigned', 'all', 'assigned'],
        },
        inbox_id: { type: 'number', description: 'Filter by inbox ID' },
        team_id: { type: 'number', description: 'Filter by team ID' },
        labels: {
          type: 'array',
          items: { type: 'string' },
          description: 'Filter by label names',
        },
        page: { type: 'number', description: 'Page number (default: 1)' },
        sort_by: {
          type: 'string',
          description: 'Sort order (default: last_activity_at_desc). last_message_at_* requires the last_message_sort feature on the account, otherwise falls back to the default.',
          enum: SORT_BY_VALUES,
        },
        ...accountIdProperty,
      },
    },
  },
  {
    name: 'get_conversation',
    description:
      'Get detailed information about a specific conversation, including contact info, assignee, labels, and recent messages.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        conversation_id: { type: 'number', description: 'The conversation ID' },
        ...accountIdProperty,
      },
      required: ['conversation_id'],
    },
  },
  {
    name: 'create_conversation',
    description:
      'Create a new conversation. Requires an inbox_id. Optionally link to a contact and send an initial message.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        inbox_id: { type: 'number', description: 'Inbox ID for the conversation' },
        contact_id: { type: 'number', description: 'Contact ID to associate' },
        message: { type: 'string', description: 'Initial message content' },
        status: {
          type: 'string',
          description: 'Initial status',
          enum: ['open', 'pending'],
        },
        assignee_id: { type: 'number', description: 'Agent ID to assign' },
        team_id: { type: 'number', description: 'Team ID to assign' },
        ...accountIdProperty,
      },
      required: ['inbox_id'],
    },
  },
  {
    name: 'update_conversation_status',
    description: 'Change the status of a conversation (open, resolved, pending, or snoozed).',
    inputSchema: {
      type: 'object' as const,
      properties: {
        conversation_id: { type: 'number', description: 'The conversation ID' },
        status: {
          type: 'string',
          description: 'New status',
          enum: ['open', 'resolved', 'pending', 'snoozed'],
        },
        ...accountIdProperty,
      },
      required: ['conversation_id', 'status'],
    },
  },
  {
    name: 'assign_conversation',
    description:
      'Assign a conversation to a specific agent, team, or both. Omit both to unassign.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        conversation_id: { type: 'number', description: 'The conversation ID' },
        assignee_id: { type: 'number', description: 'Agent ID to assign (omit to unassign agent)' },
        team_id: { type: 'number', description: 'Team ID to assign (omit to unassign team)' },
        ...accountIdProperty,
      },
      required: ['conversation_id'],
    },
  },
  {
    name: 'add_labels_to_conversation',
    description: 'Add one or more labels to a conversation. Existing labels are preserved.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        conversation_id: { type: 'number', description: 'The conversation ID' },
        labels: {
          type: 'array',
          items: { type: 'string' },
          description: 'Label names to add',
        },
        ...accountIdProperty,
      },
      required: ['conversation_id', 'labels'],
    },
  },
  {
    name: 'set_conversation_priority',
    description: 'Set the priority level of a conversation.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        conversation_id: { type: 'number', description: 'The conversation ID' },
        priority: {
          type: 'string',
          description: 'Priority level',
          enum: ['urgent', 'high', 'medium', 'low', 'none'],
        },
        ...accountIdProperty,
      },
      required: ['conversation_id', 'priority'],
    },
  },

  // ─── Messages ────────────────────────────────────────────
  {
    name: 'send_message',
    description:
      'Send a message in a conversation. Can be a regular reply or a private note (visible only to agents).',
    inputSchema: {
      type: 'object' as const,
      properties: {
        conversation_id: { type: 'number', description: 'The conversation ID' },
        content: { type: 'string', description: 'Message content' },
        private: {
          type: 'boolean',
          description: 'If true, sends as a private note (only visible to agents). Default: false',
        },
        message_type: {
          type: 'string',
          description: 'Message type',
          enum: ['outgoing', 'incoming'],
        },
        in_reply_to: {
          type: 'number',
          description: 'ID of the message in this conversation that this message replies to (sent as content_attributes.in_reply_to)',
        },
        ...accountIdProperty,
      },
      required: ['conversation_id', 'content'],
    },
  },
  {
    name: 'list_messages',
    description: 'Get a page of the latest ~20 messages, ordered chronologically. Use before to page backwards.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        conversation_id: { type: 'number', description: 'The conversation ID' },
        before: { type: 'number', description: 'Message ID: page backwards to older messages.' },
        after: { type: 'number', description: 'Message ID: retrieve messages after this ID.' },
        ...accountIdProperty,
      },
      required: ['conversation_id'],
    },
  },

  // ─── Agents ──────────────────────────────────────────────
  {
    name: 'list_agents',
    description:
      'List all agents in the Chatwoot account with their roles and availability status.',
    inputSchema: {
      type: 'object' as const,
      properties: { ...accountIdProperty },
    },
  },

  // ─── Teams ───────────────────────────────────────────────
  {
    name: 'list_teams',
    description: 'List all teams in the Chatwoot account.',
    inputSchema: {
      type: 'object' as const,
      properties: { ...accountIdProperty },
    },
  },
  {
    name: 'get_team_members',
    description: 'Get the list of agents in a specific team.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        team_id: { type: 'number', description: 'The team ID' },
        ...accountIdProperty,
      },
      required: ['team_id'],
    },
  },

  // ─── Inboxes ─────────────────────────────────────────────
  {
    name: 'list_inboxes',
    description:
      'List all inboxes (channels) in the Chatwoot account. Shows channel type, name, and configuration.',
    inputSchema: {
      type: 'object' as const,
      properties: { ...listViewProperties, ...accountIdProperty },
    },
  },

  // ─── Labels ──────────────────────────────────────────────
  {
    name: 'list_labels',
    description: 'List all labels available in the Chatwoot account.',
    inputSchema: {
      type: 'object' as const,
      properties: { ...accountIdProperty },
    },
  },
  {
    name: 'create_label',
    description: 'Create a new label for categorizing conversations and contacts.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        title: { type: 'string', description: 'Label name' },
        description: { type: 'string', description: 'Label description' },
        color: { type: 'string', description: 'Hex color code (e.g., #FF0000)' },
        show_on_sidebar: {
          type: 'boolean',
          description: 'Show label on sidebar (default: true)',
        },
        ...accountIdProperty,
      },
      required: ['title'],
    },
  },

  // ─── Canned Responses ────────────────────────────────────
  {
    name: 'list_canned_responses',
    description:
      'List all canned (pre-written) responses. These are quick reply templates for agents.',
    inputSchema: {
      type: 'object' as const,
      properties: { ...accountIdProperty },
    },
  },
  {
    name: 'create_canned_response',
    description: 'Create a new canned response template for quick replies.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        short_code: {
          type: 'string',
          description: 'Short code to trigger this response (e.g., "greeting")',
        },
        content: { type: 'string', description: 'The response content text' },
        ...accountIdProperty,
      },
      required: ['short_code', 'content'],
    },
  },

  // ─── Reports ─────────────────────────────────────────────
  {
    name: 'get_account_report',
    description:
      'Get account-level reports and metrics (via API v2). Includes conversation counts, response times, and resolution metrics.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        metric: {
          type: 'string',
          description: 'The metric to retrieve',
          enum: [
            'conversations_count',
            'incoming_messages_count',
            'outgoing_messages_count',
            'avg_first_response_time',
            'avg_resolution_time',
            'resolutions_count',
          ],
        },
        type: {
          type: 'string',
          description: 'Report scope',
          enum: ['account', 'agent', 'inbox', 'label', 'team'],
        },
        id: { type: 'string', description: 'Entity ID when type is agent/inbox/label/team' },
        since: { type: 'string', description: 'Start timestamp (Unix timestamp or ISO 8601)' },
        until: { type: 'string', description: 'End timestamp (Unix timestamp or ISO 8601)' },
        ...accountIdProperty,
      },
      required: ['metric', 'type'],
    },
  },

  // ─── Contacts (additional) ──────────────────────────────
  {
    name: 'delete_contact',
    description: 'Permanently delete a contact and all associated data.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        contact_id: { type: 'number', description: 'The contact ID to delete' },
        ...accountIdProperty,
      },
      required: ['contact_id'],
    },
  },
  {
    name: 'filter_contacts',
    description:
      'Filter contacts using advanced query conditions. Each filter has attribute_key, operator, and value.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        ...listViewProperties,
        filters: {
          type: 'array',
          items: filterItemSchema(CONTACT_FILTER_KEYS),
          description:
            'Array of filter objects with attribute_key, filter_operator, and values (e.g., [{"attribute_key":"city","filter_operator":"equal_to","values":["Paris"]}])',
        },
        page: { type: 'number', description: 'Page number (default: 1)' },
        ...accountIdProperty,
      },
      required: ['filters'],
    },
  },

  // ─── Conversations (additional) ───────────────────────
  {
    name: 'get_conversation_labels',
    description: 'Get all labels currently applied to a conversation.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        conversation_id: { type: 'number', description: 'The conversation ID' },
        ...accountIdProperty,
      },
      required: ['conversation_id'],
    },
  },
  {
    name: 'get_conversation_counts',
    description:
      'Get conversation counts (mine, assigned, unassigned, all) for a given status. Defaults to open conversations.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        status: {
          type: 'string',
          description: 'Optional status filter',
          enum: ['open', 'resolved', 'pending', 'snoozed', 'all'],
        },
        ...accountIdProperty,
      },
    },
  },

  // ─── Messages (additional) ────────────────────────────
  {
    name: 'delete_message',
    description: 'Delete a specific message from a conversation.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        conversation_id: { type: 'number', description: 'The conversation ID' },
        message_id: { type: 'number', description: 'The message ID to delete' },
        ...accountIdProperty,
      },
      required: ['conversation_id', 'message_id'],
    },
  },

  // ─── Agents (additional) ──────────────────────────────
  {
    name: 'get_agent',
    description: 'Get detailed information about a specific agent by their ID.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        agent_id: { type: 'number', description: 'The agent ID' },
        ...accountIdProperty,
      },
      required: ['agent_id'],
    },
  },

  // ─── Teams (additional) ───────────────────────────────
  {
    name: 'get_team',
    description: 'Get detailed information about a specific team.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        team_id: { type: 'number', description: 'The team ID' },
        ...accountIdProperty,
      },
      required: ['team_id'],
    },
  },
  {
    name: 'create_team',
    description: 'Create a new team in the Chatwoot account.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        name: { type: 'string', description: 'Team name' },
        description: { type: 'string', description: 'Team description' },
        allow_auto_assign: {
          type: 'boolean',
          description: 'Allow automatic assignment of conversations (default: true)',
        },
        ...accountIdProperty,
      },
      required: ['name'],
    },
  },
  {
    name: 'update_team',
    description: 'Update an existing team. Only provided fields will be updated.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        team_id: { type: 'number', description: 'The team ID to update' },
        name: { type: 'string', description: 'New team name' },
        description: { type: 'string', description: 'New description' },
        allow_auto_assign: { type: 'boolean', description: 'Allow auto-assign' },
        ...accountIdProperty,
      },
      required: ['team_id'],
    },
  },
  {
    name: 'delete_team',
    description: 'Delete a team from the Chatwoot account.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        team_id: { type: 'number', description: 'The team ID to delete' },
        ...accountIdProperty,
      },
      required: ['team_id'],
    },
  },

  // ─── Inboxes (additional) ─────────────────────────────
  {
    name: 'get_inbox',
    description: 'Get detailed information about a specific inbox including channel configuration.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        inbox_id: { type: 'number', description: 'The inbox ID' },
        ...accountIdProperty,
      },
      required: ['inbox_id'],
    },
  },

  // ─── Labels (additional) ──────────────────────────────
  {
    name: 'update_label',
    description: 'Update an existing label. Only provided fields will be updated.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        label_id: { type: 'number', description: 'The label ID to update' },
        title: { type: 'string', description: 'New label title' },
        description: { type: 'string', description: 'New description' },
        color: { type: 'string', description: 'New hex color code (e.g., #FF0000)' },
        show_on_sidebar: { type: 'boolean', description: 'Show on sidebar' },
        ...accountIdProperty,
      },
      required: ['label_id'],
    },
  },
  {
    name: 'delete_label',
    description: 'Delete a label from the Chatwoot account.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        label_id: { type: 'number', description: 'The label ID to delete' },
        ...accountIdProperty,
      },
      required: ['label_id'],
    },
  },

  // ─── Canned Responses (additional) ────────────────────
  {
    name: 'update_canned_response',
    description: 'Update an existing canned response template.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        canned_response_id: { type: 'number', description: 'The canned response ID' },
        short_code: { type: 'string', description: 'New short code' },
        content: { type: 'string', description: 'New response content' },
        ...accountIdProperty,
      },
      required: ['canned_response_id'],
    },
  },
  {
    name: 'delete_canned_response',
    description: 'Delete a canned response template.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        canned_response_id: { type: 'number', description: 'The canned response ID to delete' },
        ...accountIdProperty,
      },
      required: ['canned_response_id'],
    },
  },

  // ─── Webhooks ────────────────────────────────────────────
  {
    name: 'list_webhooks',
    description: 'List all registered webhooks in the Chatwoot account. Returns the same fields as the API plus has_secret (true/false, null if the API omits the information); the secret value is never returned.',
    inputSchema: {
      type: 'object' as const,
      properties: { ...accountIdProperty },
    },
  },
  {
    name: 'create_webhook',
    description:
      'Register a new webhook endpoint to receive event notifications from Chatwoot.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        url: { type: 'string', description: 'The webhook endpoint URL' },
        subscriptions: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Events to subscribe to (e.g., ["conversation_created", "message_created", "conversation_status_changed"])',
        },
        ...accountIdProperty,
      },
      required: ['url', 'subscriptions'],
    },
  },
  {
    name: 'update_webhook',
    description: 'Update an existing webhook URL or subscriptions.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        webhook_id: { type: 'number', description: 'The webhook ID to update' },
        url: { type: 'string', description: 'New webhook URL' },
        subscriptions: {
          type: 'array',
          items: { type: 'string' },
          description: 'Updated event subscriptions',
        },
        ...accountIdProperty,
      },
      required: ['webhook_id'],
    },
  },
  {
    name: 'delete_webhook',
    description: 'Remove a webhook subscription.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        webhook_id: { type: 'number', description: 'The webhook ID to delete' },
        ...accountIdProperty,
      },
      required: ['webhook_id'],
    },
  },

  // ─── Reports (additional) ─────────────────────────────
  {
    name: 'get_report_summary',
    description:
      'Get a summary report with aggregated metrics for a time period (via API v2). Includes conversations_count, incoming/outgoing messages, avg response/resolution times.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        since: { type: 'string', description: 'Start timestamp (Unix timestamp or ISO 8601)' },
        until: { type: 'string', description: 'End timestamp (Unix timestamp or ISO 8601)' },
        type: {
          type: 'string',
          description: 'Report scope',
          enum: ['account', 'agent', 'inbox', 'label', 'team'],
        },
        id: { type: 'string', description: 'Entity ID when type is agent/inbox/label/team' },
        group_by: { type: 'string', description: 'Group results by period', enum: ['day', 'week', 'month', 'year'] },
        business_hours: { type: 'boolean', description: 'Calculate metrics using business hours only' },
        ...accountIdProperty,
      },
    },
  },
  // ─── Custom Attributes ───────────────────────────────────
  {
    name: 'list_custom_attributes',
    description:
      'List all custom attribute definitions. Can filter by model type (contact or conversation).',
    inputSchema: {
      type: 'object' as const,
      properties: {
        model: {
          type: 'string',
          description: 'Filter by model type',
          enum: ['contact_attribute', 'conversation_attribute'],
        },
        ...accountIdProperty,
      },
    },
  },
  {
    name: 'create_custom_attribute',
    description:
      'Create a new custom attribute definition for contacts or conversations.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        attribute_display_name: { type: 'string', description: 'Display name for the attribute' },
        attribute_display_type: {
          type: 'string',
          description: 'UI display type',
          enum: ['text', 'number', 'currency', 'percent', 'link', 'date', 'list', 'checkbox'],
        },
        attribute_description: { type: 'string', description: 'Description of the attribute' },
        attribute_key: { type: 'string', description: 'Unique key identifier (snake_case)' },
        attribute_model: {
          type: 'string',
          description: 'Model to apply attribute to',
          enum: ['contact_attribute', 'conversation_attribute'],
        },
        attribute_values: {
          type: 'array',
          items: { type: 'string' },
          description: 'Possible values (for list type)',
        },
        default_value: { type: 'string', description: 'Default value' },
        ...accountIdProperty,
      },
      required: ['attribute_display_name', 'attribute_display_type', 'attribute_key', 'attribute_model'],
    },
  },
  {
    name: 'update_custom_attribute',
    description: 'Update an existing custom attribute definition.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        attribute_id: { type: 'number', description: 'The custom attribute ID' },
        attribute_display_name: { type: 'string', description: 'New display name' },
        attribute_description: { type: 'string', description: 'New description' },
        attribute_values: {
          type: 'array',
          items: { type: 'string' },
          description: 'Updated possible values (for list type)',
        },
        default_value: { type: 'string', description: 'New default value' },
        ...accountIdProperty,
      },
      required: ['attribute_id'],
    },
  },
  {
    name: 'delete_custom_attribute',
    description: 'Delete a custom attribute definition.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        attribute_id: { type: 'number', description: 'The custom attribute ID to delete' },
        ...accountIdProperty,
      },
      required: ['attribute_id'],
    },
  },

  // ─── Automation Rules ─────────────────────────────────────
  {
    name: 'list_automation_rules',
    description: 'List all automation rules in the Chatwoot account.',
    inputSchema: {
      type: 'object' as const,
      properties: { ...accountIdProperty },
    },
  },
  {
    name: 'get_automation_rule',
    description: 'Get detailed information about a specific automation rule.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        rule_id: { type: 'number', description: 'The automation rule ID' },
        ...accountIdProperty,
      },
      required: ['rule_id'],
    },
  },
  {
    name: 'create_automation_rule',
    description:
      'Create a new automation rule with event trigger, conditions, and actions.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        name: { type: 'string', description: 'Rule name' },
        description: { type: 'string', description: 'Rule description' },
        event_name: {
          type: 'string',
          description: 'Event that triggers the rule',
          enum: [
            'conversation_created',
            'conversation_updated',
            'message_created',
          ],
        },
        conditions: {
          type: 'array',
          items: { type: 'object' },
          description:
            'Array of condition objects (e.g., [{"attribute_key":"status","filter_operator":"equal_to","values":["open"]}])',
        },
        actions: {
          type: 'array',
          items: { type: 'object' },
          description:
            'Array of action objects (e.g., [{"action_name":"assign_agent","action_params":[1]}])',
        },
        ...accountIdProperty,
      },
      required: ['name', 'event_name', 'conditions', 'actions'],
    },
  },
  {
    name: 'update_automation_rule',
    description: 'Update an existing automation rule.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        rule_id: { type: 'number', description: 'The automation rule ID' },
        name: { type: 'string', description: 'New rule name' },
        description: { type: 'string', description: 'New description' },
        event_name: {
          type: 'string',
          description: 'New event trigger',
          enum: [
            'conversation_created',
            'conversation_updated',
            'message_created',
          ],
        },
        conditions: {
          type: 'array',
          items: { type: 'object' },
          description: 'Updated conditions',
        },
        actions: {
          type: 'array',
          items: { type: 'object' },
          description: 'Updated actions',
        },
        ...accountIdProperty,
      },
      required: ['rule_id'],
    },
  },
  {
    name: 'delete_automation_rule',
    description: 'Delete an automation rule.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        rule_id: { type: 'number', description: 'The automation rule ID to delete' },
        ...accountIdProperty,
      },
      required: ['rule_id'],
    },
  },

  // ─── Custom Filters ──────────────────────────────────────
  {
    name: 'list_custom_filters',
    description:
      'List all saved custom filters. Can filter by type (conversation, contact, or report).',
    inputSchema: {
      type: 'object' as const,
      properties: {
        filter_type: {
          type: 'string',
          description: 'Filter type',
          enum: ['conversation', 'contact', 'report'],
        },
        ...accountIdProperty,
      },
    },
  },
  {
    name: 'get_custom_filter',
    description: 'Get a specific custom filter by its ID.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        filter_id: { type: 'number', description: 'The custom filter ID' },
        ...accountIdProperty,
      },
      required: ['filter_id'],
    },
  },
  {
    name: 'create_custom_filter',
    description: 'Create a new custom filter for conversations, contacts, or reports.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        name: { type: 'string', description: 'Filter name' },
        filter_type: {
          type: 'string',
          description: 'Filter type',
          enum: ['conversation', 'contact', 'report'],
        },
        query: {
          type: 'object',
          description:
            'Filter query object with conditions (e.g., {"attribute_key":"status","filter_operator":"equal_to","values":["open"]})',
        },
        ...accountIdProperty,
      },
      required: ['name', 'filter_type', 'query'],
    },
  },
  {
    name: 'update_custom_filter',
    description: 'Update an existing custom filter.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        filter_id: { type: 'number', description: 'The custom filter ID' },
        name: { type: 'string', description: 'New filter name' },
        query: { type: 'object', description: 'Updated filter query' },
        ...accountIdProperty,
      },
      required: ['filter_id'],
    },
  },
  {
    name: 'delete_custom_filter',
    description: 'Delete a custom filter.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        filter_id: { type: 'number', description: 'The custom filter ID to delete' },
        ...accountIdProperty,
      },
      required: ['filter_id'],
    },
  },

  // ─── Conversations (filter) ───────────────────────────
  {
    name: 'filter_conversations',
    description:
      'Filter conversations using advanced query conditions. Each filter has attribute_key, filter_operator, values, and optional query_operator (AND/OR).',
    inputSchema: {
      type: 'object' as const,
      properties: {
        ...listViewProperties,
        filters: {
          type: 'array',
          items: filterItemSchema(CONVERSATION_FILTER_KEYS),
          description:
            'Array of filter objects (e.g., [{"attribute_key":"status","filter_operator":"equal_to","values":["open"],"query_operator":"AND"}])',
        },
        page: { type: 'number', description: 'Page number (default: 1)' },
        sort_by: {
          type: 'string',
          description: 'Sort order (default: last_activity_at_desc). last_message_at_* requires the last_message_sort feature on the account, otherwise falls back to the default.',
          enum: SORT_BY_VALUES,
        },
        ...accountIdProperty,
      },
      required: ['filters'],
    },
  },

  // ─── Contacts (merge) ─────────────────────────────────
  {
    name: 'merge_contacts',
    description:
      'Merge two contacts into one. The base contact remains and receives all data (conversations, labels, custom attributes) from the mergee contact. The mergee contact is permanently deleted.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        base_contact_id: { type: 'number', description: 'The contact ID that will remain after the merge' },
        mergee_contact_id: { type: 'number', description: 'The contact ID that will be merged and deleted' },
        ...accountIdProperty,
      },
      required: ['base_contact_id', 'mergee_contact_id'],
    },
  },

  // ─── Inbox Members (agent assignments) ─────────────────
  {
    name: 'list_inbox_agents',
    description: 'List all agents assigned to a specific inbox.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        inbox_id: { type: 'number', description: 'The inbox ID' },
        ...accountIdProperty,
      },
      required: ['inbox_id'],
    },
  },
  {
    name: 'add_inbox_agents',
    description: 'Add one or more agents to an inbox by their user IDs.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        inbox_id: { type: 'number', description: 'The inbox ID' },
        user_ids: {
          type: 'array',
          items: { type: 'number' },
          description: 'Array of agent user IDs to add',
        },
        ...accountIdProperty,
      },
      required: ['inbox_id', 'user_ids'],
    },
  },
  {
    name: 'update_inbox_agents',
    description:
      'Replace the agent list for an inbox. All agents except those in user_ids will be removed.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        inbox_id: { type: 'number', description: 'The inbox ID' },
        user_ids: {
          type: 'array',
          items: { type: 'number' },
          description: 'Array of agent user IDs that should be in the inbox',
        },
        ...accountIdProperty,
      },
      required: ['inbox_id', 'user_ids'],
    },
  },
  {
    name: 'remove_inbox_agents',
    description: 'Remove one or more agents from an inbox.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        inbox_id: { type: 'number', description: 'The inbox ID' },
        user_ids: {
          type: 'array',
          items: { type: 'number' },
          description: 'Array of agent user IDs to remove',
        },
        ...accountIdProperty,
      },
      required: ['inbox_id', 'user_ids'],
    },
  },

  // ─── Team Members (add/remove) ─────────────────────────
  {
    name: 'add_team_members',
    description: 'Add one or more agents to a team by their user IDs.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        team_id: { type: 'number', description: 'The team ID' },
        user_ids: {
          type: 'array',
          items: { type: 'number' },
          description: 'Array of agent user IDs to add to the team',
        },
        ...accountIdProperty,
      },
      required: ['team_id', 'user_ids'],
    },
  },
  {
    name: 'remove_team_members',
    description: 'Remove one or more agents from a team.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        team_id: { type: 'number', description: 'The team ID' },
        user_ids: {
          type: 'array',
          items: { type: 'number' },
          description: 'Array of agent user IDs to remove from the team',
        },
        ...accountIdProperty,
      },
      required: ['team_id', 'user_ids'],
    },
  },

  // ─── Contact Labels ────────────────────────────────────
  {
    name: 'get_contact_labels',
    description: 'Get all labels currently applied to a specific contact.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        contact_id: { type: 'number', description: 'The contact ID' },
        ...accountIdProperty,
      },
      required: ['contact_id'],
    },
  },
  {
    name: 'add_labels_to_contact',
    description:
      'Set labels on a contact. Provide the full list of labels that should be applied (replaces existing labels).',
    inputSchema: {
      type: 'object' as const,
      properties: {
        contact_id: { type: 'number', description: 'The contact ID' },
        labels: {
          type: 'array',
          items: { type: 'string' },
          description: 'Label names to apply to the contact',
        },
        ...accountIdProperty,
      },
      required: ['contact_id', 'labels'],
    },
  },

  // ─── Conversation Custom Attributes ───────────────────
  {
    name: 'set_conversation_custom_attributes',
    description:
      'Set custom attributes on a conversation. Useful for tagging conversations with metadata like order IDs, categories, etc. By default (merge: true) the current attributes are read first and the received keys are merged on top, so omitted top-level keys are kept. The merge is shallow: a nested object under a key you send replaces the existing nested object entirely (inner keys are not merged). This is a client-side read-modify-write and is NOT atomic: a concurrent write between the read and the write can be lost. Pass merge: false to replace the whole attribute hash (keys you omit are deleted).',
    inputSchema: {
      type: 'object' as const,
      properties: {
        merge: { type: 'boolean', default: true, description: 'Default true: read the current attributes and merge the received top-level keys on top (shallow: nested objects are replaced whole; not atomic). false: replace all attributes, deleting the keys you omit.' },
        conversation_id: { type: 'number', description: 'The conversation ID' },
        custom_attributes: {
          type: 'object',
          description: 'Custom attributes as key-value pairs (e.g., {"order_id": "12345", "priority_tier": "gold"})',
        },
        ...accountIdProperty,
      },
      required: ['conversation_id', 'custom_attributes'],
    },
  },

  // ─── Custom Attributes (get by ID) ────────────────────
  {
    name: 'get_custom_attribute',
    description: 'Get details of a specific custom attribute definition by its ID.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        attribute_id: { type: 'number', description: 'The custom attribute definition ID' },
        ...accountIdProperty,
      },
      required: ['attribute_id'],
    },
  },

  // ─── Integrations ─────────────────────────────────────
  {
    name: 'list_integrations',
    description: 'List all available integrations (apps) in the Chatwoot account.',
    inputSchema: {
      type: 'object' as const,
      properties: { ...accountIdProperty },
    },
  },

  // ─── Inbox Agent Bot ──────────────────────────────────
  {
    name: 'get_inbox_agent_bot',
    description: 'Get the agent bot associated with a specific inbox, if any.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        inbox_id: { type: 'number', description: 'The inbox ID' },
        ...accountIdProperty,
      },
      required: ['inbox_id'],
    },
  },

  // ─── Contactable Inboxes ──────────────────────────────
  {
    name: 'get_contactable_inboxes',
    description:
      'Get the list of inboxes through which a contact can be reached. Useful for determining available channels for a contact.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        contact_id: { type: 'number', description: 'The contact ID' },
        ...accountIdProperty,
      },
      required: ['contact_id'],
    },
  },

  // ─── Team Members (update) ────────────────────────────
  {
    name: 'update_team_members',
    description:
      'Replace the agent list for a team. Sets exactly the provided user IDs as team members.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        team_id: { type: 'number', description: 'The team ID' },
        user_ids: {
          type: 'array',
          items: { type: 'number' },
          description: 'Array of agent user IDs that should be in the team',
        },
        ...accountIdProperty,
      },
      required: ['team_id', 'user_ids'],
    },
  },

  // ─── Reports v2 (additional) ──────────────────────────
  {
    name: 'get_conversation_statistics',
    description:
      'Get conversation statistics grouped by entity (via API v2). Returns metrics like conversations_count, avg_first_response_time, avg_resolution_time per entity.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        entity_type: {
          type: 'string',
          description: 'Entity to group statistics by',
          enum: ['agent', 'team', 'inbox', 'channel'],
        },
        since: { type: 'string', description: 'Start timestamp (Unix timestamp)' },
        until: { type: 'string', description: 'End timestamp (Unix timestamp)' },
        business_hours: { type: 'boolean', description: 'Calculate metrics using business hours only' },
        ...accountIdProperty,
      },
      required: ['entity_type'],
    },
  },
  {
    name: 'get_conversation_metrics',
    description:
      'Get conversation metrics for the account or a specific agent (via API v2). Returns open, unattended, and unassigned conversation counts.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        type: {
          type: 'string',
          description: 'Metric scope',
          enum: ['account', 'agent'],
        },
        user_id: { type: 'string', description: 'Agent user ID (required when type is "agent")' },
        ...accountIdProperty,
      },
      required: ['type'],
    },
  },
  {
    name: 'get_first_response_time_report',
    description:
      'Get first response time distribution grouped by channel (via API v2). Shows how quickly agents respond across different channels.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        since: { type: 'string', description: 'Start timestamp (Unix timestamp)' },
        until: { type: 'string', description: 'End timestamp (Unix timestamp)' },
        ...accountIdProperty,
      },
    },
  },
  {
    name: 'get_inbox_label_matrix_report',
    description:
      'Get a matrix report of conversations grouped by inbox and label (via API v2). Useful for understanding label distribution across inboxes.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        since: { type: 'string', description: 'Start timestamp (Unix timestamp)' },
        until: { type: 'string', description: 'End timestamp (Unix timestamp)' },
        inbox_ids: {
          type: 'array',
          items: { type: 'number' },
          description: 'Filter by specific inbox IDs',
        },
        label_ids: {
          type: 'array',
          items: { type: 'number' },
          description: 'Filter by specific label IDs',
        },
        ...accountIdProperty,
      },
    },
  },
  {
    name: 'get_outgoing_messages_report',
    description:
      'Get outgoing messages count grouped by entity (via API v2). Shows message volume per agent, team, inbox, or label.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        group_by: {
          type: 'string',
          description: 'Entity to group messages by',
          enum: ['agent', 'team', 'inbox', 'label'],
        },
        since: { type: 'string', description: 'Start timestamp (Unix timestamp)' },
        until: { type: 'string', description: 'End timestamp (Unix timestamp)' },
        ...accountIdProperty,
      },
      required: ['group_by'],
    },
  },

  // ─── Profile ──────────────────────────────────────────
  {
    name: 'get_profile',
    description: 'Get the profile of the authenticated user, including `accounts` (id, name, role): use it to discover valid account_id values in multi-account mode. Does not require account_id.',
    inputSchema: {
      type: 'object' as const,
      properties: { ...accountIdProperty },
    },
  },

  // ─── Inbox message templates ──────────────────────────
  {
    name: 'list_message_templates',
    description:
      'List the WhatsApp message templates synced for an inbox (WhatsApp Cloud and Twilio WhatsApp inboxes only). Optionally filter by exact template name.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        inbox_id: { type: 'number', description: 'The inbox ID' },
        name: { type: 'string', description: 'Exact template name to filter by (friendly_name for Twilio WhatsApp)' },
        ...accountIdProperty,
      },
      required: ['inbox_id'],
    },
  },

  // ─── Conversations (unread counts, custom attributes) ─
  {
    name: 'get_conversation_unread_counts',
    description:
      'Get unread conversation counts for the current agent, grouped by inbox, label and team. Requires the conversation_unread_counts feature enabled on the account (403 otherwise).',
    inputSchema: {
      type: 'object' as const,
      properties: {
        ...accountIdProperty,
      },
    },
  },
  {
    name: 'delete_conversation_custom_attributes',
    description:
      'Remove specific custom attribute keys from a conversation. DESTRUCTIVE: blocked in safe mode.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        conversation_id: { type: 'number', description: 'The conversation ID' },
        custom_attributes: { type: 'array', items: { type: 'string' }, description: 'Custom attribute keys to remove' },
        ...accountIdProperty,
      },
      required: ['conversation_id', 'custom_attributes'],
    },
  },

  // ─── Companies (CRM) ─────────────────────────────────
  {
    name: 'list_companies',
    description:
      'List companies (50 per page). Requires the companies feature enabled on the account.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        page: { type: 'number', description: 'Page number (default: 1)' },
        sort: { type: 'string', description: COMPANY_SORT_DESC },
        ...accountIdProperty,
      },
    },
  },
  {
    name: 'search_companies',
    description:
      'Search companies by name or domain.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        q: { type: 'string', description: 'Search query (name or domain)' },
        page: { type: 'number', description: 'Page number (default: 1)' },
        sort: { type: 'string', description: COMPANY_SORT_DESC },
        ...accountIdProperty,
      },
      required: ['q'],
    },
  },
  {
    name: 'get_company',
    description:
      'Get a company by ID.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        company_id: { type: 'number', description: 'The company ID' },
        ...accountIdProperty,
      },
      required: ['company_id'],
    },
  },
  {
    name: 'create_company',
    description:
      'Create a company.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        name: { type: 'string', description: 'Company name' },
        domain: { type: 'string', description: 'Company domain (e.g. example.com)' },
        description: { type: 'string', description: 'Company description' },
        additional_attributes: { type: 'object', description: 'Additional attributes (e.g. social_profiles with http(s) URLs)' },
        custom_attributes: { type: 'object', description: 'Custom attributes as key-value pairs' },
        ...accountIdProperty,
      },
      required: ['name'],
    },
  },
  {
    name: 'update_company',
    description:
      'Update a company. custom_attributes are merged with existing ones, but additional_attributes REPLACES the whole object: read the company first and send the full object to avoid losing fields.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        company_id: { type: 'number', description: 'The company ID' },
        name: { type: 'string', description: 'Company name' },
        domain: { type: 'string', description: 'Company domain' },
        description: { type: 'string', description: 'Company description' },
        additional_attributes: { type: 'object', description: 'Additional attributes. Replaces the existing object entirely (not merged).' },
        custom_attributes: { type: 'object', description: 'Custom attributes to merge as key-value pairs' },
        ...accountIdProperty,
      },
      required: ['company_id'],
    },
  },
  {
    name: 'delete_company',
    description:
      'Delete a company (processed asynchronously). DESTRUCTIVE: blocked in safe mode.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        company_id: { type: 'number', description: 'The company ID' },
        ...accountIdProperty,
      },
      required: ['company_id'],
    },
  },
  {
    name: 'delete_company_custom_attributes',
    description:
      'Remove specific custom attribute keys from a company. DESTRUCTIVE: blocked in safe mode.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        company_id: { type: 'number', description: 'The company ID' },
        custom_attributes: { type: 'array', items: { type: 'string' }, description: 'Custom attribute keys to remove' },
        ...accountIdProperty,
      },
      required: ['company_id', 'custom_attributes'],
    },
  },
  {
    name: 'list_company_contacts',
    description:
      'List contacts that belong to a company (25 per page), optionally filtered by name, email, phone or identifier.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        ...listViewProperties,
        company_id: { type: 'number', description: 'The company ID' },
        q: { type: 'string', description: 'Filter by name, email, phone number or identifier' },
        page: { type: 'number', description: 'Page number (default: 1)' },
        ...accountIdProperty,
      },
      required: ['company_id'],
    },
  },
  {
    name: 'search_company_contacts',
    description:
      'Search account contacts that are NOT yet in the company (candidates to add), by name, email, phone or identifier.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        ...listViewProperties,
        company_id: { type: 'number', description: 'The company ID' },
        q: { type: 'string', description: 'Search query' },
        page: { type: 'number', description: 'Page number (default: 1)' },
        ...accountIdProperty,
      },
      required: ['company_id', 'q'],
    },
  },
  {
    name: 'add_company_contact',
    description:
      'Add an existing contact to a company. A contact belongs to at most one company: if it already belongs to another company it is MOVED to this one.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        company_id: { type: 'number', description: 'The company ID' },
        contact_id: { type: 'number', description: 'The contact ID to add' },
        ...accountIdProperty,
      },
      required: ['company_id', 'contact_id'],
    },
  },
  {
    name: 'remove_company_contact',
    description:
      'Remove a contact from a company (the contact itself is not deleted). DESTRUCTIVE: blocked in safe mode.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        company_id: { type: 'number', description: 'The company ID' },
        contact_id: { type: 'number', description: 'The contact ID to remove' },
        ...accountIdProperty,
      },
      required: ['company_id', 'contact_id'],
    },
  },
  {
    name: 'list_company_conversations',
    description:
      'List conversations of all contacts in a company.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        ...listViewProperties,
        company_id: { type: 'number', description: 'The company ID' },
        sort_by: { type: 'string', description: 'Sort order (default: last_activity_at_desc). last_message_at_* requires the last_message_sort feature on the account, otherwise falls back to the default.', enum: SORT_BY_VALUES },
        page: { type: 'number', description: 'Page number (default: 1)' },
        ...accountIdProperty,
      },
      required: ['company_id'],
    },
  },
  {
    name: 'filter_company_conversations',
    description:
      'Filter the conversations of a company using advanced query conditions (same filter format as filter_conversations).',
    inputSchema: {
      type: 'object' as const,
      properties: {
        ...listViewProperties,
        company_id: { type: 'number', description: 'The company ID' },
        filters: { type: 'array', items: filterItemSchema(CONVERSATION_FILTER_KEYS), description: 'Array of filter objects (attribute_key, filter_operator, values, query_operator)' },
        page: { type: 'number', description: 'Page number (default: 1)' },
        sort_by: { type: 'string', description: 'Sort order (default: last_activity_at_desc). last_message_at_* requires the last_message_sort feature on the account, otherwise falls back to the default.', enum: SORT_BY_VALUES },
        ...accountIdProperty,
      },
      required: ['company_id', 'filters'],
    },
  },
  {
    name: 'list_company_notes',
    description:
      'List notes of all contacts in a company (20 per page), optionally filtered by text. Read-only: notes are created on contacts.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        company_id: { type: 'number', description: 'The company ID' },
        q: { type: 'string', description: 'Filter notes containing this text' },
        page: { type: 'number', description: 'Page number (default: 1)' },
        ...accountIdProperty,
      },
      required: ['company_id'],
    },
  },
  ...diagnosticTools,
  ...guideTools,
  ...aggregateTools,
]);
