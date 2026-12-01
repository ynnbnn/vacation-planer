using from './planning/annotations';
using from './daysoff/annotations';

using PlannerService as service from '../srv/planner-service';

// free-text search is not useful for these small lists
annotate service.PlannedAbsences with @Capabilities.SearchRestrictions.Searchable: false;
annotate service.CustomDaysOff with @Capabilities.SearchRestrictions.Searchable: false;
annotate service.HolidayOverrides with @Capabilities.SearchRestrictions.Searchable: false;
annotate service.EffectiveHolidays with @Capabilities.SearchRestrictions.Searchable: false;
annotate service.KimaiSyncEntries with @Capabilities.SearchRestrictions.Searchable: false;
