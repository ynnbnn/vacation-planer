using PlannerService as service from '../../srv/planner-service';

// ------------------------------------------------------------ custom days off

annotate service.CustomDaysOff with @(
  UI.HeaderInfo                       : {
    TypeName      : '{i18n>CustomDayOff}',
    TypeNamePlural: '{i18n>CustomDaysOff}',
    Title         : {Value: name},
    Description   : {Value: date}
  },
  UI.LineItem                         : [
    {Value: date},
    {Value: weekdayText},
    {Value: name}
  ],
  UI.SelectionPresentationVariant #tab: {
    Text               : '{i18n>CustomDaysOff}',
    SelectionVariant   : {SelectOptions: []},
    PresentationVariant: {
      SortOrder     : [{
        Property  : date,
        Descending: true
      }],
      Visualizations: ['@UI.LineItem']
    }
  },
  UI.Facets                           : [{
    $Type : 'UI.ReferenceFacet',
    ID    : 'General',
    Label : '{i18n>General}',
    Target: '@UI.FieldGroup#General'
  }],
  UI.FieldGroup #General              : {Data: [
    {Value: date},
    {Value: name},
    {Value: weekdayText}
  ]}
);

// ---------------------------------------------------------- holiday overrides

annotate service.HolidayOverrides with @(
  UI.HeaderInfo                       : {
    TypeName      : '{i18n>HolidayOverride}',
    TypeNamePlural: '{i18n>HolidayOverrides}',
    Title         : {Value: date},
    Description   : {Value: name}
  },
  UI.LineItem                         : [
    {Value: date},
    {Value: name},
    {Value: active},
    {Value: computedHoliday},
    {
      Value      : effectText,
      Criticality: effectCriticality
    }
  ],
  UI.SelectionPresentationVariant #tab: {
    Text               : '{i18n>HolidayOverrides}',
    SelectionVariant   : {SelectOptions: []},
    PresentationVariant: {
      SortOrder     : [{
        Property  : date,
        Descending: true
      }],
      Visualizations: ['@UI.LineItem']
    }
  },
  UI.Facets                           : [{
    $Type : 'UI.ReferenceFacet',
    ID    : 'General',
    Label : '{i18n>General}',
    Target: '@UI.FieldGroup#General'
  }],
  UI.FieldGroup #General              : {Data: [
    {Value: date},
    {Value: active},
    {Value: name},
    {Value: computedHoliday},
    {
      Value      : effectText,
      Criticality: effectCriticality
    }
  ]},
  Common.SideEffects #date            : {
    SourceProperties: [
      date,
      active
    ],
    TargetProperties: [
      'computedHoliday',
      'effectText',
      'effectCriticality'
    ]
  }
);

annotate service.HolidayOverrides with {
  active            @Common.QuickInfo: '{i18n>HolidayActiveInfo}';
  effectCriticality @UI.Hidden;
};

// --------------------------------------------------------- effective holidays

annotate service.EffectiveHolidays with @(
  UI.HeaderInfo                       : {
    TypeName      : '{i18n>EffectiveHoliday}',
    TypeNamePlural: '{i18n>EffectiveHolidays}',
    Title         : {Value: name}
  },
  UI.LineItem                         : [
    {Value: date},
    {Value: weekdayText},
    {Value: name},
    {Value: source},
    {Value: onWorkday}
  ],
  UI.SelectionPresentationVariant #tab: {
    Text               : '{i18n>EffectiveHolidaysTab}',
    SelectionVariant   : {SelectOptions: []},
    PresentationVariant: {Visualizations: ['@UI.LineItem']}
  }
);

annotate service.EffectiveHolidays with {
  year @UI.Hidden;
};
