ALTER TABLE schools
  ADD COLUMN student_number_counter integer NOT NULL DEFAULT 0
  CHECK (student_number_counter BETWEEN 0 AND 9999);

CREATE UNIQUE INDEX student_profiles_school_student_number_unique
  ON student_profiles (school_id, student_number)
  WHERE student_number IS NOT NULL AND btrim(student_number) <> '';

UPDATE schools school
   SET student_number_counter = GREATEST(
     school.student_number_counter,
     COALESCE((
       SELECT max(substring(profile.student_number from 3)::integer)
         FROM student_profiles profile
        WHERE profile.school_id = school.id
          AND profile.student_number ~ '^91[0-9]{4}$'
     ), 0)
   );

UPDATE student_profiles profile
   SET student_number = '91' || lpad(roster.roster_order::text, 4, '0')
  FROM (
    WITH eligible_students AS (
      SELECT DISTINCT c.school_id, cm.student_user_id, u.full_name, u.email
        FROM classes c
        JOIN academic_years ay
          ON ay.id = c.academic_year_id AND ay.school_id = c.school_id
        JOIN class_memberships cm
          ON cm.class_id = c.id AND cm.school_id = c.school_id AND cm.status = 'active'
        JOIN users u ON u.id = cm.student_user_id AND u.role = 'student' AND u.status = 'active'
        JOIN student_profiles sp
          ON sp.user_id = u.id AND sp.school_id = c.school_id
       WHERE upper(trim(c.code)) = '11A2'
         AND ay.name = '2026-2027'
         AND c.status = 'active'
         AND EXISTS (
           SELECT 1
             FROM classes target_class
             JOIN academic_years target_year
               ON target_year.id = target_class.academic_year_id
              AND target_year.school_id = target_class.school_id
             JOIN class_memberships target_membership
               ON target_membership.class_id = target_class.id
              AND target_membership.school_id = target_class.school_id
              AND target_membership.status = 'active'
             JOIN users target_user
               ON target_user.id = target_membership.student_user_id
              AND target_user.role = 'student' AND target_user.status = 'active'
            WHERE target_class.school_id = c.school_id
              AND upper(trim(target_class.code)) = '11A2'
              AND target_year.name = '2026-2027'
              AND target_class.status = 'active'
              AND lower(trim(target_user.full_name)) = lower('Lê Văn An')
         )
    ),
    ranked_students AS (
      SELECT school_id, student_user_id,
             row_number() OVER (
               PARTITION BY school_id
               ORDER BY
                 CASE WHEN lower(trim(full_name)) = lower('Lê Văn An') THEN 0 ELSE 1 END,
                 lower(regexp_replace(trim(full_name), '^.*[[:space:]]', '')),
                 lower(trim(full_name)),
                 lower(email),
                 student_user_id
             ) AS roster_order
        FROM eligible_students
    )
    SELECT school_id, student_user_id, roster_order
      FROM ranked_students
     WHERE roster_order <= 9999
  ) roster
 WHERE profile.user_id = roster.student_user_id
   AND profile.school_id = roster.school_id
   AND profile.student_number IS NULL;

UPDATE schools school
   SET student_number_counter = GREATEST(
     school.student_number_counter,
     COALESCE((
       SELECT max(substring(profile.student_number from 3)::integer)
         FROM student_profiles profile
        WHERE profile.school_id = school.id
          AND profile.student_number ~ '^91[0-9]{4}$'
     ), 0)
   );
