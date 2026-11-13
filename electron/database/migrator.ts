import { Migration, MigrationProvider } from 'kysely';

import * as m001 from './migrations/001_initial';
import * as m002 from './migrations/002_project_color';
import * as m003 from './migrations/003_task_read_at';
import * as m004 from './migrations/004_agent_messages';
import * as m005 from './migrations/005_task_last_read_index';
import * as m006 from './migrations/006_task_interaction_mode';
import * as m007 from './migrations/007_task_interaction_mode_default_plan';
import * as m008 from './migrations/008_settings';
import * as m009 from './migrations/009_task_user_completed';
import * as m011 from './migrations/011_add_session_allowed_tools';
import * as m012 from './migrations/012_task_nullable_name';
import * as m013 from './migrations/013_project_sort_order';
import * as m014 from './migrations/014_project_worktrees_path';
import * as m015 from './migrations/015_task_sort_order';
import * as m016 from './migrations/016_project_default_branch';
import * as m017 from './migrations/017_task_branch_name';
import * as m018 from './migrations/018_tokens_and_providers_rework';
import * as m019 from './migrations/019_project_commands';
import * as m020 from './migrations/020_provider_integration';
import * as m021 from './migrations/021_mcp_templates';
import * as m022 from './migrations/022_task_source_branch';
import * as m023 from './migrations/023_add_task_summaries';
import * as m024 from './migrations/024_multi_work_items';
import * as m025 from './migrations/025_task_model_preference';
import * as m026 from './migrations/026_agent_backend_abstraction';
import * as m027 from './migrations/027_task_pending_message';
import * as m028 from './migrations/028_v2_normalization';
import * as m029 from './migrations/029_project_todos';
import * as m030 from './migrations/030_replace_lastreadindex_with_hasunread';
import * as m031 from './migrations/031_project_completion_context';
import * as m032 from './migrations/032_task_steps';
import * as m033 from './migrations/033_completion_usage';
import * as m034 from './migrations/034_rename_session_rules';
import * as m035 from './migrations/035_restore_tasks_id_default';
import * as m036 from './migrations/036_task_step_auto_start';
import * as m037 from './migrations/037_project_priority';
import * as m038 from './migrations/038_feed_notes';
import * as m039 from './migrations/039_command_confirm_before_run';
import * as m040 from './migrations/040_pr_view_snapshots';
import * as m041 from './migrations/041_notifications';
import * as m042 from './migrations/042_tracked_pipelines';
import * as m043 from './migrations/043_project_show_work_items_in_feed';
import * as m044 from './migrations/044_project_show_prs_in_feed';
import * as m045 from './migrations/045_tracked_pipeline_visible';
import * as m046 from './migrations/046_project_ai_skill_slots';
import * as m047 from './migrations/047_task_type';
import * as m048 from './migrations/048_project_protected_branches';
import * as m049 from './migrations/049_per_source_feed_priority';
import * as m050 from './migrations/050_command_sort_order';
import * as m051 from './migrations/051_project_favorite_branches';
import * as m052 from './migrations/052_task_parent_task_id';
import * as m053 from './migrations/053_migrate_prompt_snippets_format';
import * as m054 from './migrations/054_tracked_pipeline_sort_order';
import * as m055 from './migrations/055_usage_snapshots';
import * as m056 from './migrations/056_project_default_model_preference';
import * as m057 from './migrations/057_command_names_and_groups';
import * as m058 from './migrations/058_feed_notes_blocknote_content';
import * as m059 from './migrations/059_task_step_thinking_effort';
import * as m060 from './migrations/060_project_logos';
import * as m061 from './migrations/061_project_summary';
import * as m062 from './migrations/062_migrate_project_logo_files';
import * as m063 from './migrations/063_project_auto_pull_source_branch';
import * as m064 from './migrations/064_project_commit_no_verify';
import * as m065 from './migrations/065_compress_raw_messages';
import * as m066 from './migrations/066_task_todo_items';
import * as m067 from './migrations/067_ai_usage_tracking';
import * as m068 from './migrations/068_run_command_env_vars';
import * as m069 from './migrations/069_work_activity_events';
import * as m070 from './migrations/070_migrate_prompt_preface_array';
import * as m071 from './migrations/071_project_archived_at';
import * as m072 from './migrations/072_global_mcp_servers';
import * as m073 from './migrations/073_run_command_port_override';
import * as m074 from './migrations/074_migrate_preference_memory';
import * as m075 from './migrations/075_project_work_item_title_parser';
import * as m076 from './migrations/076_work_item_summaries';
import * as m077 from './migrations/077_task_step_archived_at';
import * as m078 from './migrations/078_pr_workspace_support';
import * as m079 from './migrations/079_migrate_agent_memory';
import * as m080 from './migrations/080_project_mobile_preview_config';
import * as m081 from './migrations/081_mobile_preview_device_usage';
import * as m082 from './migrations/082_project_command_favorites';
import * as m083 from './migrations/083_retire_pr_workspace_cleanup_pending';
import * as m084 from './migrations/084_project_env_vars';
import * as m085 from './migrations/085_project_command_hidden';
import * as m086 from './migrations/086_project_queue_pr_auto_complete';
import * as m087 from './migrations/087_project_command_group_stages';
import * as m088 from './migrations/088_message_query_indexes';
import * as m089 from './migrations/089_project_command_group_favorites';
import * as m090 from './migrations/090_project_auto_accept_on_task_creation';
import * as m091 from './migrations/091_project_work_item_display_config';
import * as m092 from './migrations/092_model_profiles_and_project_policy';
import * as m093 from './migrations/093_drop_project_default_backend';
import * as m094 from './migrations/094_mobile_build_store';
import * as m095 from './migrations/095_mobile_build_artifact_names';
import * as m096 from './migrations/096_mobile_build_artifact_repository';
import * as m097 from './migrations/097_repair_codex_subagent_cards';
import * as m098 from './migrations/098_command_output_chunks';

const migrations: Record<string, Migration> = {
  '001_initial': m001,
  '002_project_color': m002,
  '003_task_read_at': m003,
  '004_agent_messages': m004,
  '005_task_last_read_index': m005,
  '006_task_interaction_mode': m006,
  '007_task_interaction_mode_default_plan': m007,
  '008_settings': m008,
  '009_task_user_completed': m009,
  '011_add_session_allowed_tools': m011,
  '012_task_nullable_name': m012,
  '013_project_sort_order': m013,
  '014_project_worktrees_path': m014,
  '015_task_sort_order': m015,
  '016_project_default_branch': m016,
  '017_task_branch_name': m017,
  '018_tokens_and_providers_rework': m018,
  '019_project_commands': m019,
  '020_provider_integration': m020,
  '021_mcp_templates': m021,
  '022_task_source_branch': m022,
  '023_add_task_summaries': m023,
  '024_multi_work_items': m024,
  '025_task_model_preference': m025,
  '026_agent_backend_abstraction': m026,
  '027_task_pending_message': m027,
  '028_v2_normalization': m028,
  '029_project_todos': m029,
  '030_replace_lastreadindex_with_hasunread': m030,
  '031_project_completion_context': m031,
  '032_task_steps': m032,
  '033_completion_usage': m033,
  '034_rename_session_rules': m034,
  '035_restore_tasks_id_default': m035,
  '036_task_step_auto_start': m036,
  '037_project_priority': m037,
  '038_feed_notes': m038,
  '039_command_confirm_before_run': m039,
  '040_pr_view_snapshots': m040,
  '041_notifications': m041,
  '042_tracked_pipelines': m042,
  '043_project_show_work_items_in_feed': m043,
  '044_project_show_prs_in_feed': m044,
  '045_tracked_pipeline_visible': m045,
  '046_project_ai_skill_slots': m046,
  '047_task_type': m047,
  '048_project_protected_branches': m048,
  '049_per_source_feed_priority': m049,
  '050_command_sort_order': m050,
  '051_project_favorite_branches': m051,
  '052_task_parent_task_id': m052,
  '053_migrate_prompt_snippets_format': m053,
  '054_tracked_pipeline_sort_order': m054,
  '055_usage_snapshots': m055,
  '056_project_default_model_preference': m056,
  '057_command_names_and_groups': m057,
  '058_feed_notes_blocknote_content': m058,
  '059_task_step_thinking_effort': m059,
  '060_project_logos': m060,
  '061_project_summary': m061,
  '062_migrate_project_logo_files': m062,
  '063_project_auto_pull_source_branch': m063,
  '064_project_commit_no_verify': m064,
  '065_compress_raw_messages': m065,
  '066_task_todo_items': m066,
  '067_ai_usage_tracking': m067,
  '068_run_command_env_vars': m068,
  '069_work_activity_events': m069,
  '070_migrate_prompt_preface_array': m070,
  '071_project_archived_at': m071,
  '072_global_mcp_servers': m072,
  '073_run_command_port_override': m073,
  '074_migrate_preference_memory': m074,
  '075_project_work_item_title_parser': m075,
  '076_work_item_summaries': m076,
  '077_task_step_archived_at': m077,
  '078_pr_workspace_support': m078,
  '079_migrate_agent_memory': m079,
  '080_project_mobile_preview_config': m080,
  '081_mobile_preview_device_usage': m081,
  '082_project_command_favorites': m082,
  '083_retire_pr_workspace_cleanup_pending': m083,
  '084_project_env_vars': m084,
  '085_project_command_hidden': m085,
  '086_project_queue_pr_auto_complete': m086,
  '087_project_command_group_stages': m087,
  '088_message_query_indexes': m088,
  '089_project_command_group_favorites': m089,
  '090_project_auto_accept_on_task_creation': m090,
  '091_project_work_item_display_config': m091,
  '092_model_profiles_and_project_policy': m092,
  '093_drop_project_default_backend': m093,
  '094_mobile_build_store': m094,
  '095_mobile_build_artifact_names': m095,
  '096_mobile_build_artifact_repository': m096,
  '097_repair_codex_subagent_cards': m097,
  '098_command_output_chunks': m098,
};

export const migrationProvider: MigrationProvider = {
  async getMigrations() {
    return migrations;
  },
};
