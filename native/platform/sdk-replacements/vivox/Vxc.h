// ======================================================================
//
// Vxc.h  (wasm64 port, SDK burn-down: our own header)
//
// Handles, the message/request/response/event base records, the enumerations, and the state records of the
// diagnostic dump.
//
// Part of our replacement for the Vivox SDK headers (external/3rd/library/vivox/include). Their only users are
// the SOE wrapper vivoxSharedWrapper (Vivox.h, Vivox.inl), its browser layer VivoxUnavailable.cpp and, through
// Vivox.h, clientUserInterface's CuiVoiceChatManager/CuiVoiceChatEventHandler. All of them define
// VIVOX_TYPES_ONLY: the wrapper loads vivoxsdk.dll at run time and calls it through pointers, so only types are
// needed. In the browser (as in the native x64 client, which cannot load the shipped 32-bit vivoxsdk.dll) that
// load fails, no request is ever created and no message is ever received, so none of these types is filled in.
//
// Declared: exactly the types, members and enumerators the compiled wrapper code names (clang AST usage census of
// the three translation units, 21 Dec 2026), plus the leading base member every request, response and event
// carries. Enumerator values are the SDK's own wire values. Member order is ours. C++ only.
//
// ======================================================================

#ifndef INCLUDED_SwgSdkReplacement_Vxc_H
#define INCLUDED_SwgSdkReplacement_Vxc_H

// Opaque strings the SDK hands out: request cookies and connector/account/session handles.
typedef char *VX_COOKIE;
typedef VX_COOKIE VX_HANDLE;
// Instance handle (vx_alloc_sdk_handle), stamped on every message.
typedef unsigned int VX_SDK_HANDLE;

typedef struct vx_message_base vx_message_base_t;
typedef struct vx_req_base vx_req_base_t;
typedef struct vx_resp_base vx_resp_base_t;
typedef struct vx_evt_base vx_evt_base_t;
typedef struct vx_device vx_device_t;
typedef struct vx_participant vx_participant_t;
typedef struct vx_state_account vx_state_account_t;
typedef struct vx_state_connector vx_state_connector_t;
typedef struct vx_state_participant vx_state_participant_t;
typedef struct vx_state_session vx_state_session_t;
typedef struct vx_state_sessiongroup vx_state_sessiongroup_t;

typedef enum vx_buddy_management_mode : int
{
	mode_application = 4
} vx_buddy_management_mode;

typedef enum vx_connector_mode : int
{
	connector_mode_normal = 0
} vx_connector_mode;

typedef enum vx_diagnostic_dump_level : int
{
	diagnostic_dump_level_all = 0,
	diagnostic_dump_level_sessions = 1
} vx_diagnostic_dump_level;

typedef enum vx_event_type : int
{
	evt_account_login_state_change = 2,
	evt_aux_audio_properties = 11,
	evt_buddy_and_group_list_changed = 17,
	evt_idle_state_changed = 19,
	evt_keyboard_mouse = 18,
	evt_media_stream_updated = 20,
	evt_message = 10,
	evt_participant_added = 26,
	evt_participant_removed = 27,
	evt_participant_updated = 28,
	evt_server_app_data = 35,
	evt_session_added = 24,
	evt_session_notification = 9,
	evt_session_removed = 25,
	evt_session_updated = 31,
	evt_sessiongroup_added = 22,
	evt_sessiongroup_removed = 23,
	evt_text_stream_updated = 21,
	evt_user_app_data = 36,
	evt_voice_service_connection_state_changed = 39
} vx_event_type;

typedef enum vx_login_state_change_state : int
{
	login_state_error = 100,
	login_state_logged_in = 1,
	login_state_logged_out = 0,
	login_state_logging_in = 2,
	login_state_logging_out = 3,
	login_state_resetting = 4
} vx_login_state_change_state;

typedef enum vx_message_type : int
{
	msg_event = 3,
	msg_response = 2
} vx_message_type;

typedef enum vx_notification_type : int
{
	notification_hand_lowered = 2,
	notification_hand_raised = 3
} vx_notification_type;

typedef enum vx_participant_removed_reason : int
{
	participant_banned = 3,
	participant_kicked = 2,
	participant_left = 0,
	participant_timeout = 1
} vx_participant_removed_reason;

typedef enum vx_participant_type : int
{
	participant_moderator = 1
} vx_participant_type;

typedef enum vx_response_type : int
{
	resp_account_channel_add_moderator = 50,
	resp_account_channel_get_moderators = 52,
	resp_account_channel_remove_moderator = 51,
	resp_account_channel_update = 35,
	resp_account_login = 3,
	resp_account_logout = 4,
	resp_aux_capture_audio_start = 97,
	resp_aux_capture_audio_stop = 98,
	resp_aux_diagnostic_state_dump = 129,
	resp_aux_get_capture_devices = 88,
	resp_aux_get_render_devices = 87,
	resp_aux_global_monitor_keyboard_mouse = 99,
	resp_aux_play_audio_buffer = 110,
	resp_aux_render_audio_stop = 96,
	resp_aux_set_capture_device = 90,
	resp_aux_set_mic_level = 93,
	resp_aux_set_render_device = 89,
	resp_aux_set_speaker_level = 94,
	resp_aux_start_buffer_capture = 109,
	resp_channel_ban_user = 57,
	resp_channel_kick_user = 59,
	resp_channel_mute_all_users = 60,
	resp_channel_mute_user = 56,
	resp_connector_create = 1,
	resp_connector_initiate_shutdown = 2,
	resp_connector_mute_local_mic = 61,
	resp_connector_mute_local_speaker = 62,
	resp_connector_set_local_mic_volume = 63,
	resp_connector_set_local_speaker_volume = 64,
	resp_session_create = 16,
	resp_session_media_disconnect = 19,
	resp_session_mute_local_speaker = 22,
	resp_session_send_message = 72,
	resp_session_send_notification = 75,
	resp_session_set_3d_position = 28,
	resp_session_set_local_speaker_volume = 23,
	resp_session_set_participant_mute_for_me = 27,
	resp_session_set_participant_volume_for_me = 26,
	resp_session_terminate = 21,
	resp_sessiongroup_add_session = 8,
	resp_sessiongroup_create = 6,
	resp_sessiongroup_remove_session = 9,
	resp_sessiongroup_set_tx_session = 13,
	resp_sessiongroup_terminate = 7
} vx_response_type;

typedef enum vx_session_answer_mode : int
{
	mode_verify_answer = 2
} vx_session_answer_mode;

typedef enum vx_session_media_state : int
{
	session_media_connected = 2,
	session_media_connecting = 6,
	session_media_disconnected = 1,
	session_media_disconnecting = 7,
	session_media_hold = 4,
	session_media_none = 0,
	session_media_refer = 5,
	session_media_ringing = 3
} vx_session_media_state;

typedef enum vx_session_text_state : int
{
	session_text_connected = 1
} vx_session_text_state;

typedef enum vx_text_mode : int
{
	text_mode_disabled = 0,
	text_mode_enabled = 1
} vx_text_mode;

struct vx_message_base
{
	vx_message_type type;
	VX_SDK_HANDLE sdk_handle;
};

struct vx_req_base
{
	vx_message_base_t message;
	VX_COOKIE cookie;
};

struct vx_resp_base
{
	vx_message_base_t message;
	vx_response_type type;
	int return_code;
	int status_code;
	char *status_string;
	vx_req_base_t *request;
};

struct vx_evt_base
{
	vx_message_base_t message;
	vx_event_type type;
};

struct vx_device
{
	char *device;
};

struct vx_participant
{
	int is_moderator;
	char *uri;
};

struct vx_state_account
{
	char *account_handle;
	char *account_uri;
	char *display_name;
	vx_state_sessiongroup_t **state_sessiongroups;
	int state_sessiongroups_count;
};

struct vx_state_connector
{
	char *connector_handle;
	int mic_mute;
	int mic_vol;
	int speaker_mute;
	int speaker_vol;
	vx_state_account_t **state_accounts;
	int state_accounts_count;
};

struct vx_state_participant
{
	char *display_name;
	double energy;
	int is_audio_enabled;
	int is_audio_moderator_muted;
	int is_audio_muted_for_me;
	int is_hand_raised;
	int is_speaking;
	int is_text_enabled;
	int is_text_moderator_muted;
	int is_text_muted_for_me;
	int is_typing;
	char *uri;
	int volume;
};

struct vx_state_session
{
	int has_audio;
	int has_text;
	int is_audio_muted_for_me;
	int is_connected;
	int is_focused;
	int is_incoming;
	int is_positional;
	int is_text_muted_for_me;
	int is_transmitting;
	char *name;
	int session_font_id;
	char *session_handle;
	int state_participant_count;
	vx_state_participant_t **state_participants;
	char *uri;
	int volume;
};

struct vx_state_sessiongroup
{
	char *sessiongroup_handle;
	vx_state_session_t **state_sessions;
	int state_sessions_count;
};


#endif
