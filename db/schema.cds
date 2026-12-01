namespace planner;

using {
  cuid,
  managed,
  sap.common.CodeList
} from '@sap/cds/common';

/**
 * Kind of a planned absence:
 *  VACATION     – consumes vacation days, neutral for the overtime balance
 *  COMPENSATION – weekday without work, costs one target day of balance
 *  DAYOFF       – other day off without balance effect (e.g. unpaid / special leave)
 */
@title: '{i18n>AbsenceType}'
entity AbsenceTypes : CodeList {
  key code : String(20) @title: '{i18n>Code}';
}

/**
 * Approval status of a planned absence:
 *  PLANNED  – only planned, never written to Kimai
 *  APPROVED – approved; vacation is synchronised to Kimai on request
 */
@title: '{i18n>AbsenceStatus}'
entity AbsenceStatuses : CodeList {
  key code : String(20) @title: '{i18n>Code}';
}

/** Future absences entered by the user, used for the forecast. */
@title: '{i18n>PlannedAbsence}'
entity PlannedAbsences : cuid, managed {
  dateFrom     : Date                                             @mandatory  @title: '{i18n>DateFrom}';
  dateTo       : Date                                             @mandatory  @title: '{i18n>DateTo}';
  type         : Association to AbsenceTypes                      @mandatory  @title: '{i18n>AbsenceType}';
  status       : Association to AbsenceStatuses default 'PLANNED' @title: '{i18n>AbsenceStatus}';
  note         : String(500)                                      @title: '{i18n>Note}';
  kimaiEntries : Association to many KimaiSyncEntries
                   on kimaiEntries.absenceID = $self.ID           @title: '{i18n>KimaiEntries}';
}

/**
 * Kimai timesheets created by this app (one per vacation day).
 * Only entries recorded here AND tagged "ferienplaner" in Kimai may ever be
 * changed or deleted by the app. Rows outlive deleted absences (absenceID is a
 * plain UUID, no foreign key) so the next sync can remove their Kimai entries.
 */
@title: '{i18n>KimaiEntry}'
@assert.unique: {kimaiId: [kimaiId]}
entity KimaiSyncEntries : cuid {
  absenceID   : UUID         @title: '{i18n>PlannedAbsence}';
  date        : Date         @mandatory  @title: '{i18n>Date}';
  kimaiId     : Integer      @mandatory  @title: '{i18n>KimaiId}';
  description : String(500)  @title: '{i18n>Description}';
  syncedAt    : Timestamp    @cds.on.insert: $now  @title: '{i18n>SyncedAt}';
}

/** Additional days without target time, e.g. company bridge days. */
@title: '{i18n>CustomDayOff}'
@assert.unique: {date: [date]}
entity CustomDaysOff : cuid, managed {
  date : Date         @mandatory  @title: '{i18n>Date}';
  name : String(100)  @mandatory  @title: '{i18n>Name}';
}

/**
 * Adjustments to the computed public holidays:
 *  active = false → disables a computed holiday on that date
 *  active = true  → adds an extra holiday on that date
 */
@title: '{i18n>HolidayOverride}'
@assert.unique: {date: [date]}
entity HolidayOverrides : cuid, managed {
  date   : Date         @mandatory  @title: '{i18n>Date}';
  name   : String(100)  @title: '{i18n>Name}';
  active : Boolean default true @title: '{i18n>HolidayActive}';
}
