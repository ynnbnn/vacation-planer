using planner from '../db/schema';

@path: '/odata/v4/planner'
service PlannerService {
  @odata.draft.enabled
  entity PlannedAbsences  as projection on planner.PlannedAbsences {
    *,
    // computed on read, see planner-service.js
    virtual null as workdays          : Integer     @title: '{i18n>Workdays}',
    virtual null as kimaiDays         : Integer     @title: '{i18n>KimaiDays}',
    virtual null as plannedDays       : Integer     @title: '{i18n>PlannedDaysCount}',
    virtual null as effectText        : String(100) @title: '{i18n>Effect}',
    virtual null as effectCriticality : Integer     @title: '{i18n>Criticality}',
    virtual null as kimaiText         : String(100) @title: '{i18n>KimaiSync}',
  };

  /** Kimai entries created by the vacation sync (read-only). */
  @readonly
  entity KimaiSyncEntries as projection on planner.KimaiSyncEntries;

  @readonly
  entity AbsenceStatuses  as projection on planner.AbsenceStatuses;

  @odata.draft.enabled
  entity CustomDaysOff    as projection on planner.CustomDaysOff {
    *,
    virtual null as weekdayText : String(20) @title: '{i18n>Weekday}',
  };

  @odata.draft.enabled
  entity HolidayOverrides as projection on planner.HolidayOverrides {
    *,
    virtual null as computedHoliday   : String(100) @title: '{i18n>ComputedHoliday}',
    virtual null as effectText        : String(100) @title: '{i18n>Effect}',
    virtual null as effectCriticality : Integer     @title: '{i18n>Criticality}',
  };

  /** Effective holidays (computed for the current and next year, overrides applied). */
  @readonly
  @cds.persistence.skip
  @title: '{i18n>EffectiveHoliday}'
  entity EffectiveHolidays {
    key date        : Date        @title: '{i18n>Date}';
        name        : String(100) @title: '{i18n>Name}';
        weekdayText : String(20)  @title: '{i18n>Weekday}';
        year        : Integer     @title: '{i18n>Year}';
        source      : String(30)  @title: '{i18n>Source}';
        onWorkday   : Boolean     @title: '{i18n>OnWorkday}';
  }

  @readonly
  entity AbsenceTypes     as projection on planner.AbsenceTypes;

  type KimaiStatus {
    configured         : Boolean;
    connected          : Boolean;
    entriesSinceCutoff : Integer;
    cutoffDate         : Date;
    message            : String;
  }

  // All durations in seconds; *Text fields are formatted as h:mm for display.

  type Balance {
    cutoffDate  : Date;
    asOf        : Date;
    target      : Integer;
    actual      : Integer;
    balance     : Integer;
    targetText  : String;
    actualText  : String;
    balanceText : String;
  }

  type MonthRow {
    month          : String(7);
    ![from]           : Date;
    to             : Date;
    target         : Integer;
    actual         : Integer;
    diff           : Integer;
    cumulative     : Integer;
    targetText     : String;
    actualText     : String;
    diffText       : String;
    cumulativeText : String;
  }

  type WeekDay {
    date         : Date;
    target       : Integer;
    actual       : Integer;
    diff         : Integer;
    holiday      : String;
    customDayOff : String;
    targetText   : String;
    actualText   : String;
    diffText     : String;
  }

  type Week {
    ![from]           : Date;
    to             : Date;
    asOf           : Date;
    target         : Integer;
    actual         : Integer;
    diff           : Integer;
    targetFullWeek : Integer;
    targetText     : String;
    actualText     : String;
    diffText       : String;
    days           : many WeekDay;
  }

  type Vacation {
    year                 : Integer;
    asOf                 : Date;
    entitlementDays      : Decimal(5, 2);
    deductedDays         : Decimal(5, 2); // deficit of the previous year deducted
    takenDays            : Decimal(5, 2);
    plannedDays          : Decimal(5, 2);
    openDays             : Decimal(5, 2);
    deadline             : Date;          // rest valid until (31.01. of the following year)
    remainingWorkdays    : Integer;
    carryOverYear        : Integer;
    carryOverDays        : Decimal(5, 2);
    carryOverTakenDays   : Decimal(5, 2);
    carryOverPlannedDays : Decimal(5, 2);
    carryOverOpenDays    : Decimal(5, 2);
    carryOverDeadline    : Date;
    carryOverExpired     : Boolean;
    warningLevel      : String; // none | warning | error
    warning           : String;
  }

  type Forecast {
    targetDate           : Date;
    balanceToday         : Integer;
    balanceEffect        : Integer;
    balanceAtTarget      : Integer;
    compensationDays     : Integer;
    vacationDays         : Integer;
    dayOffDays           : Integer;
    vacationYear         : Integer;
    vacationDeadline     : Date;
    expiringVacationDays : Decimal(5, 2);
    balanceTodayText     : String;
    balanceEffectText    : String;
    balanceAtTargetText  : String;
  }

  type Dashboard {
    today       : Date;
    generatedAt : Timestamp;
    kimaiOk     : Boolean;
    message     : String;
    balance     : Balance;
    vacation    : Vacation;
    week        : Week;
    months      : many MonthRow;
    forecast    : Forecast;
  }

  type SyncOperation {
    action      : String(20); // create | update | delete | skip | forget | protected
    actionText  : String(40);
    date        : Date;
    absenceID   : UUID;
    absenceText : String(200);
    kimaiId     : Integer;
    message     : String(300);
    ok          : Boolean;
  }

  type SyncPreview {
    enabled    : Boolean;
    message    : String;
    planToken  : String(64);
    changes    : Integer;
    operations : many SyncOperation;
  }

  type SyncResult {
    ok         : Boolean;
    message    : String;
    succeeded  : Integer;
    failed     : Integer;
    operations : many SyncOperation;
  }

  type Holiday {
    date : Date;
    name : String;
  }

  /** Connectivity check against Kimai (read-only). Never returns the token. */
  function kimaiStatus()                          returns KimaiStatus;

  /** Overtime balance up to and including `date` (default: yesterday). */
  function balance(date : Date)                   returns Balance;

  /** Months from the cutoff up to and including `until` (default: yesterday). */
  function monthlyOverview(until : Date)          returns many MonthRow;

  /** Week (Mon–Sun) containing `date` (default: today); totals up to and including `date`. */
  function week(date : Date)                      returns Week;

  /** Vacation summary for `year` (default: current) as of `asOf` (default: today), incl. rest of the previous year. */
  function vacation(year : Integer, asOf : Date)  returns Vacation;

  /** Balance forecast for `targetDate` (default: next vacation deadline 31.01.). */
  function forecast(targetDate : Date)                      returns Forecast;

  /** Everything the dashboard needs in one call; `refresh` bypasses the Kimai cache. */
  function dashboard(targetDate : Date, refresh : Boolean) returns Dashboard;

  /** Preview of the vacation sync to Kimai (nothing is written). */
  function syncPreview()                                    returns SyncPreview;

  /** Executes the vacation sync; refused if the plan differs from the preview (`planToken`). */
  action   syncExecute(planToken : String)                  returns SyncResult;

  /** Effective holidays of a year (computed, with overrides applied). */
  function holidays(year : Integer)               returns many Holiday;
}
